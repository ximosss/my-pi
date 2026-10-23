# File artifact actions

The only new actions are **Copy file path** and **Show in Finder / File Explorer / file manager**. Existing download links and previews remain unchanged. There is no automatic external opening, default-browser lookup, or Office application launcher.

- Copy always copies the file's actual path, including remote paths, spaces, Unicode and punctuation. It does not copy a download URL or a `file://` URL.
- Reveal is enabled only when local desktop capability is available. On macOS it selects the file in Finder. Windows selects it in File Explorer. Linux opens the containing directory; exact selection is not promised.
- Unsupported environments disable Reveal but keep Copy and Download. A failed reveal produces a short, non-blocking hint, not an error overlay.
- Rendering messages, opening files in the viewer and switching tabs never launches an application.

The actions appear beside file-backed Markdown links/images, written-file chips, sent attachment cards and viewer toolbars. In-memory/model-hosted images without a filesystem path keep their existing image UI.

## Local reveal capability

Native file-manager reveal is disabled by default. To enable it on the same desktop computer as the My pi server:

```sh
PI_WEB_LOCAL_FILE_ACTIONS=1 npm run dev
```

For an installed Safari Web App, this variable belongs in its server startup environment when deploying the feature. Source changes do not modify the running service, launchd or installed applications.

Do not enable this variable on remote/headless servers, including services reached through SSH/VS Code port forwarding. A transparent loopback tunnel cannot reliably prove that the browser and server are on the same computer. Remote/SSH, mobile and non-loopback clients retain Copy and Download; the SSH relay explicitly blocks native reveal requests.

The endpoint accepts only `POST { filePath, sessionId, action: "reveal" }`; `"open"` and arbitrary application/command arguments are rejected. GET only reports capability. Requests require opt-in, loopback authority, consistent local forwarding metadata, same-origin JSON and the existing authentication checks. Native paths must be authorized regular files under the exact source Chat's read policy; realpath/root/reference checks prevent symlink escapes. Windows paths are encoded as data, never interpolated as script. Native commands only invoke a file manager, never the file itself.

Linux reveal requires `/usr/bin/xdg-open` and a functioning desktop session. Missing helpers or a headless session fail gently. No packages are installed automatically.

## Verification

Unit tests cover copying/download authority, reveal-only validation, local/remote/mobile/CSRF gates, realpath checks and structured native arguments. `node e2e/file-actions.mjs` runs a disposable source-checkout server with a temporary agent profile, verifies clipboard behavior, native-reveal requests and graceful fallback, and preserves existing previews/downloads. File-manager launches are mocked; Windows/Linux still need platform acceptance testing. Do not run it concurrently with another dev server for this checkout.
