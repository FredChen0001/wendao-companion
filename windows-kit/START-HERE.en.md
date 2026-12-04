# Install or update Wendao on Windows

Use DSH Desktop on Windows x64. We recommend the latest release that meets the minimum in kit.json (required_dsh). Select your game workspace and open a main chat session. Give DSH the absolute path to the kit ZIP and ask:

> Read UPGRADE.md from this ZIP. Install or update Wendao in my current Desktop workspace, verify the plugin and PoB engine, and install or enable a visible browser in the same setup. Verify navigation and reading a page in a main session.

The guide covers first installation, an in-place upgrade, Python, browser setup and recovery. Follow Desktop confirmation or restart prompts. Ask for `wendao_status` afterwards to check the workspace, version and PoB engine. Open My Build and import a PoB share code into an empty slot.

For offline mechanics and translations, supply a compatible game-data ZIP separately. To check integrity in PowerShell, use `Get-FileHash -Algorithm SHA256 <path-to-zip>` and compare the result with the distributor's checksum.
