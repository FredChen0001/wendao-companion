# Reporting a security issue / 安全报告

Use the repository's **Security → Report a vulnerability** option if enabled, or contact a maintainer privately. Include the affected plugin and DSH versions, OS and a redacted reproduction. Share sensitive files only through an agreed private channel.

请隐去账户、角色、工作区路径和凭据。请勿在公开 issue 中上传聊天记录、完整游戏资料包、环境文件或签名私钥。发现已公开的有效凭据时，请先在发行方撤销或轮换，再清理文件和历史。

The source contains a public Ed25519 verification key. To sign your own data releases, generate a separate key pair into an existing private directory outside this repository. Configure its public key as shown in examples/windows.patch.example.yml.
