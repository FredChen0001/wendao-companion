"""Small, defensive client for poe.ninja's supported economy API.

The client deliberately keeps the upstream response intact while exposing a
name lookup useful to the admin price page.  It uses a short in-process cache
and ETags so a refresh of the UI does not turn into a burst of requests.
"""

from __future__ import annotations

import json
import re
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


POE1_EXCHANGE_TYPES = (
    "Currency",
    "Fragment",
    "Runegraft",
    "AllflameEmber",
    "Tattoo",
    "Omen",
    "DjinnCoin",
    "Ducat",
    "EnshroudingCrystal",
    "DivinationCard",
    "Artifact",
    "Oil",
    "DeliriumOrb",
    "Scarab",
    "Astrolabe",
    "Fossil",
    "Resonator",
    "Essence",
)
POE1_ITEM_TYPES = (
    "Wombgift",
    "Corpse",
    "Incubator",
    "UniqueWeapon",
    "UniqueArmour",
    "UniqueAccessory",
    "UniqueFlask",
    "UniqueJewel",
    "ForbiddenJewel",
    "ShrineBelt",
    "UniqueTincture",
    "UniqueRelic",
    "SkillGem",
    "ImbuedGem",
    "ClusterJewel",
    "Map",
    "BlightedMap",
    "BlightRavagedMap",
    "UniqueMap",
    "ValdoMap",
    "Invitation",
    "Memory",
    "IncursionTemple",
    "ScryingOrb",
    "BaseType",
    "Flask",
    "Beast",
    "Vial",
)


class EconomyApiError(RuntimeError):
    """An actionable upstream or validation error."""

    def __init__(self, message: str, *, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


@dataclass
class _CacheEntry:
    fetched_at: float
    etag: str | None
    payload: dict[str, Any]


class PoeNinjaEconomyClient:
    """Client for PoE 1 economy endpoints, with bounded lookup behaviour."""

    BASE_URL = "https://poe.ninja/poe1/api/economy"
    CACHE_TTL_SECONDS = 300.0
    DEFAULT_TIMEOUT_SECONDS = 15.0
    MAX_CATEGORY_REQUESTS = 40
    _cache: dict[str, _CacheEntry] = {}
    _cache_lock = threading.Lock()

    def __init__(
        self, *, user_agent: str = "WendaoCrawler/0.1 (economy lookup)"
    ) -> None:
        self.user_agent = user_agent

    def leagues(self) -> list[dict[str, str]]:
        payload = self._get("/leagues")
        if not isinstance(payload, list):
            raise EconomyApiError("poe.ninja returned an invalid league list")
        result = []
        for item in payload:
            if isinstance(item, dict) and item.get("id") and item.get("name"):
                result.append({"id": str(item["id"]), "name": str(item["name"])})
        if not result:
            raise EconomyApiError("poe.ninja returned no economy leagues")
        return result

    def search(self, *, league: str, query: str, mode: str = "auto") -> dict[str, Any]:
        league = league.strip()
        query = query.strip()
        mode = mode.strip().casefold()
        if mode not in {"auto", "exchange", "items"}:
            raise EconomyApiError("mode must be auto, exchange or items", status=400)
        if not league:
            raise EconomyApiError("League is required", status=400)
        if not query:
            raise EconomyApiError("Item name is required", status=400)
        if len(league) > 100 or len(query) > 120:
            raise EconomyApiError("League or item name is too long", status=400)

        # The likely family is attempted first.  If it produces no match, the
        # other family is searched.  This keeps a normal lookup to one or two
        # category requests while retaining a complete fallback.
        exchange_first = self._looks_like_exchange_item(query)
        families = [("exchange", POE1_EXCHANGE_TYPES), ("items", POE1_ITEM_TYPES)]
        if mode == "exchange":
            families = [families[0]]
        elif mode == "items":
            families = [families[1]]
        elif not exchange_first:
            families.reverse()

        attempted: list[str] = []
        matches: list[dict[str, Any]] = []
        errors: list[str] = []
        request_budget_exhausted = False
        for family, types in families:
            for category in types:
                if len(attempted) >= self.MAX_CATEGORY_REQUESTS:
                    errors.append(
                        f"lookup stopped after {self.MAX_CATEGORY_REQUESTS} category requests"
                    )
                    request_budget_exhausted = True
                    break
                attempted.append(f"{family}:{category}")
                try:
                    payload = self._get_overview(family, league, category)
                except EconomyApiError as exc:
                    errors.append(f"{family}/{category}: {exc}")
                    # A category 404 is expected when a temporary league has
                    # no data; continue and let the UI show a useful summary.
                    continue
                found = self._find_matches(
                    payload, query, family=family, category=category
                )
                matches.extend(found)
                if found and mode == "auto":
                    # Exact matches are sufficient; don't fan out into every
                    # category once the requested item was found.
                    if any(item.get("match_kind") == "exact" for item in found):
                        break
            if request_budget_exhausted:
                break
            if matches and mode == "auto":
                break

        # Prefer exact name matches and remove duplicate representations from
        # the same endpoint/category while retaining both API families.
        unique: dict[tuple[str, str, str], dict[str, Any]] = {}
        for item in matches:
            key = (
                item["source"],
                item["type"],
                item.get("id") or item.get("details_id") or item["name"],
            )
            unique.setdefault(key, item)
        matches = sorted(
            unique.values(),
            key=lambda item: (
                item.get("match_kind") != "exact",
                item["name"].casefold(),
            ),
        )
        retrieved_at = datetime.now(UTC).isoformat()
        for item in matches:
            family = "exchange" if item["source"] == "exchange overview" else "items"
            path = (
                "/exchange/current/overview"
                if family == "exchange"
                else "/stash/current/item/overview"
            )
            item["source_url"] = (
                f"{self.BASE_URL}{path}?{urlencode({'league': league, 'type': item['type']})}"
            )
            item["retrieved_at"] = retrieved_at
        return {
            "league": league,
            "query": query,
            "mode": mode,
            "retrieved_at": retrieved_at,
            "items": matches,
            "attempted": attempted,
            "errors": errors,
            "source": "poe.ninja",
        }

    def _get_overview(self, family: str, league: str, category: str) -> dict[str, Any]:
        if family == "exchange":
            path = "/exchange/current/overview"
        else:
            path = "/stash/current/item/overview"
        return self._get(path, league=league, type=category)

    def _get(self, path: str, **params: str) -> Any:
        query = urlencode(params)
        url = f"{self.BASE_URL}{path}" + (f"?{query}" if query else "")
        now = time.monotonic()
        with self._cache_lock:
            cached = self._cache.get(url)
            if cached and now - cached.fetched_at < self.CACHE_TTL_SECONDS:
                return cached.payload
            etag = cached.etag if cached else None
        headers = {"Accept": "application/json", "User-Agent": self.user_agent}
        if etag:
            headers["If-None-Match"] = etag
        try:
            request = Request(url, headers=headers, method="GET")
            with urlopen(request, timeout=self.DEFAULT_TIMEOUT_SECONDS) as response:
                body = response.read()
                status = getattr(response, "status", 200)
                response_etag = response.headers.get("ETag")
        except HTTPError as exc:
            if exc.code == 304 and cached:
                with self._cache_lock:
                    self._cache[url] = _CacheEntry(now, cached.etag, cached.payload)
                return cached.payload
            if exc.code == 404:
                raise EconomyApiError(
                    "category or league not found (404)", status=404
                ) from exc
            if exc.code == 429:
                raise EconomyApiError(
                    "upstream rate limited the request (429); retry later", status=429
                ) from exc
            if exc.code in {401, 403}:
                raise EconomyApiError(
                    f"upstream denied the request ({exc.code})", status=exc.code
                ) from exc
            raise EconomyApiError(
                f"upstream HTTP error ({exc.code})", status=exc.code
            ) from exc
        except (TimeoutError, URLError) as exc:
            raise EconomyApiError(
                "cannot reach poe.ninja or request timed out"
            ) from exc
        if status != 200:
            raise EconomyApiError(f"upstream returned HTTP {status}", status=status)
        try:
            payload = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise EconomyApiError("poe.ninja returned invalid JSON") from exc
        if not isinstance(payload, dict) and path != "/leagues":
            raise EconomyApiError("poe.ninja returned an invalid overview")
        with self._cache_lock:
            self._cache[url] = _CacheEntry(now, response_etag, payload)
        return payload

    @classmethod
    def _find_matches(
        cls, payload: dict[str, Any], query: str, *, family: str, category: str
    ) -> list[dict[str, Any]]:
        tokens = cls._tokens(query)
        lines = payload.get("lines") if isinstance(payload, dict) else []
        if not isinstance(lines, list):
            return []
        metadata = payload.get("items") or payload.get("currencyDetails") or []
        metadata_by_id = {
            str(item.get("id")): item
            for item in metadata
            if isinstance(item, dict) and item.get("id") is not None
        }
        result = []
        for line in lines:
            if not isinstance(line, dict):
                continue
            meta = metadata_by_id.get(str(line.get("id")), {})
            name = str(
                line.get("currencyTypeName")
                or line.get("name")
                or meta.get("name")
                or ""
            )
            details_id = str(line.get("detailsId") or meta.get("detailsId") or "")
            base_type = str(line.get("baseType") or "")
            haystack = cls._normalise(" ".join((name, details_id, base_type)))
            if not all(token in haystack for token in tokens):
                continue
            exact = cls._normalise(query) in {
                cls._normalise(name),
                cls._normalise(details_id),
                cls._normalise(base_type),
            }
            item: dict[str, Any] = {
                "source": (
                    "exchange overview"
                    if family == "exchange"
                    else "stash item overview"
                ),
                "type": category,
                "id": line.get("id") or details_id,
                "name": name or details_id,
                "details_id": details_id,
                "match_kind": "exact" if exact else "contains",
                "raw": line,
            }
            if family == "exchange":
                item.update(
                    {
                        "primary": payload.get("core", {}).get("primary"),
                        "secondary": payload.get("core", {}).get("secondary"),
                        "primary_value": line.get("primaryValue"),
                        "volume_primary_value": line.get("volumePrimaryValue"),
                        "max_volume_currency": line.get("maxVolumeCurrency"),
                        "max_volume_rate": line.get("maxVolumeRate"),
                        "sparkline": line.get("sparkline"),
                    }
                )
            else:
                item.update(
                    {
                        "chaos_value": line.get("chaosValue"),
                        "divine_value": line.get("divineValue"),
                        "exalted_value": line.get("exaltedValue"),
                        "listing_count": line.get("listingCount"),
                        "observation_count": line.get("count"),
                        "base_type": base_type,
                        "variant": line.get("variant"),
                        "gem_level": line.get("gemLevel"),
                        "gem_quality": line.get("gemQuality"),
                        "corrupted": line.get("corrupted"),
                        "sparkline": line.get("sparkLine"),
                    }
                )
            result.append(item)
        return result

    @staticmethod
    def _normalise(value: str) -> str:
        return re.sub(r"[^a-z0-9]+", " ", value.casefold()).strip()

    @classmethod
    def _tokens(cls, value: str) -> list[str]:
        return [token for token in cls._normalise(value).split() if token]

    @classmethod
    def _looks_like_exchange_item(cls, value: str) -> bool:
        hints = {
            "orb",
            "shard",
            "fragment",
            "scarab",
            "essence",
            "fossil",
            "resonator",
            "oil",
            "tattoo",
            "omen",
            "catalyst",
            "currency",
            "divine",
            "exalted",
            "chaos",
        }
        return bool(hints.intersection(cls._tokens(value)))
