# Aeio — Release & Code-Signing Guide

This document describes the manual steps required to configure production signing, notarization, and automated GitHub Actions release builds for Aeio.

---

## 1. Secrets Reference & Generation

All signing credentials and private keys must be stored in your GitHub repository secrets (**Settings → Secrets and variables → Actions**). Never commit these values into source control.

| Secret Name | Description | Platform | Official Documentation |
| :--- | :--- | :--- | :--- |
| `APPLE_CERTIFICATE` | Base64-encoded `.p12` Developer ID signing certificate (optional for unsigned CI) | macOS | [Apple Developer Certificates](https://developer.apple.com/support/certificates/) |
| `APPLE_CERTIFICATE_PASSWORD` | Password for the `.p12` certificate file | macOS | [Apple Developer Certificates](https://developer.apple.com/support/certificates/) |
| `APPLE_SIGNING_IDENTITY` | Full name of Apple Developer ID Certificate (e.g. `Developer ID Application: Your Name (TEAM_ID)`) | macOS | [Apple Developer Certificates](https://developer.apple.com/support/certificates/) |
| `APPLE_ID` | Your Apple Developer account email address | macOS | [Apple ID Portal](https://appleid.apple.com/) |
| `APPLE_PASSWORD` | App-specific password generated for notarization | macOS | [Sign in with App-Specific Passwords](https://support.apple.com/en-us/102654) |
| `APPLE_TEAM_ID` | 10-character Apple Developer Team ID | macOS | [Locate your Team ID](https://developer.apple.com/help/account/manage-your-team/locate-your-team-id/) |
| `WINDOWS_CERTIFICATE` | Base64-encoded `.pfx` code-signing certificate | Windows | [Microsoft SignTool Documentation](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) |
| `WINDOWS_CERTIFICATE_PASSWORD` | Password protecting the `.pfx` certificate file | Windows | [Microsoft Certificate Export](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/exporting-a-test-certificate) |
| `TAURI_SIGNING_PRIVATE_KEY` | Private signing key generated for secure updates | All | [Tauri Updater Signing Guide](https://v2.tauri.app/plugin/updater/) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Password protecting the Tauri private key | All | [Tauri Updater Configuration](https://v2.tauri.app/plugin/updater/) |

---

## 2. Optional Tauri Updater Keypair

The placeholder `plugins.updater` block is intentionally omitted from `src-tauri/tauri.conf.json` until production signing keys and an update host are configured. To enable signed auto-updates later:

1. Install `tauri-plugin-updater` in `src-tauri/Cargo.toml` and register it in `src-tauri/src/lib.rs`.
2. In your local terminal, generate a minisign keypair:
   ```bash
   npx @tauri-apps/cli signer generate -w ~/.tauri/aeio.key
   ```
3. Copy the output **public key** into `src-tauri/tauri.conf.json`:
   ```json
   "plugins": {
     "updater": {
       "pubkey": "<PASTE_YOUR_PUBLIC_KEY_HERE>",
       "endpoints": [
         "https://your-domain.com/downloads/latest.json"
       ]
     }
   }
   ```
4. Store `~/.tauri/aeio.key` contents as `TAURI_SIGNING_PRIVATE_KEY` in GitHub repo secrets.

---

## 3. Adding Secrets to GitHub Repository

1. Navigate to your repository on GitHub: `https://github.com/jaggureddy11/aeio`.
2. Click **Settings** → **Secrets and variables** → **Actions**.
3. Under **Repository secrets**, click **New repository secret**.
4. Add each secret listed in Section 1.

---

## 4. Triggering an Automated Signed Release

Once secrets and the updater public key are in place:

1. Update the version string in `package.json` and `src-tauri/tauri.conf.json` (e.g. `0.1.0`).
2. Commit and tag the release:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
3. GitHub Actions will launch `.github/workflows/release.yml`, executing a **4-target parallel matrix** plus a **`checksums`** aggregation job:
   - `macos-aarch64` (`macos-latest`): Apple Silicon `.dmg`/`.app` installer.
   - `macos-x86_64` (`macos-latest`): Intel `.dmg`/`.app` installer.
   - `windows-x86_64` (`windows-latest`): Windows `.msi`/NSIS installer.
   - `linux-x86_64` (`ubuntu-22.04`): Linux `.AppImage`/`.deb` packages.
   - `checksums`: Aggregates per-platform SHA-256 fragments into **`SHA256SUMS.txt`**, uploads it as an artifact, and attaches it to the GitHub Release.
4. All release bundles and `SHA256SUMS.txt` are uploaded to the GitHub Release. Signing secrets are optional so unsigned CI builds still succeed.

---

## 5. Post-Download Checksum & Signature Verification

Verify integrity first against the release's `SHA256SUMS.txt`:

```bash
# macOS
shasum -a 256 -c --ignore-missing SHA256SUMS.txt
# Linux
sha256sum -c --ignore-missing SHA256SUMS.txt
```

```powershell
# Windows (PowerShell)
Get-FileHash <installer-file> -Algorithm SHA256
Select-String -Path SHA256SUMS.txt -Pattern "<installer-file>" -SimpleMatch
```

After verifying checksums (for signed builds):

### macOS (`.app` / `.dmg`)
Run the macOS code-signing validation utility:
```bash
codesign -dv --verbose=4 /Applications/Aeio.app
```
Confirm:
- `Authority=Developer ID Application: Your Name (TEAM_ID)`
- `Authority=Developer ID Certification Authority`
- `Authority=Apple Root CA`
- `TeamIdentifier=YOUR_TEAM_ID`
- `Sealed Resources=version 2 rules...`

Check Gatekeeper notarization status:
```bash
spctl --assess --type execute --verbose /Applications/Aeio.app
# Should report: /Applications/Aeio.app: accepted, source=Notarized Developer ID
```

### Windows (`.msi`)
Verify the Authenticode signature using `signtool`:
```cmd
signtool verify /pa /v Aeio.msi
```
Confirm:
- `Successfully verified: Aeio.msi`
- `Signer Certificate: Your Company / Publisher`
