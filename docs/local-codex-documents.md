# Local Codex document integration

This is an opt-in, personal-machine adapter, not a redistribution of Codex's resources. The repository contains the importer, runtime host adapter and attachment UI/API. Original resources and their licenses stay under the git-ignored `.local/` directory and are excluded from Next file tracing and the npm package allowlist.

## Import the installed resources

Run from the **working directory of the my-pi server you intend to use**:

```sh
node bin/import-codex-documents.mjs
```

Defaults:

- Source plugins: `~/.codex/plugins/cache/openai-primary-runtime`
- Original dependency runtime: `~/.cache/codex-runtimes/codex-primary-runtime`
- Local destination: `.local/codex-documents`

The importer selects the plugin version matching the installed runtime's `bundleVersion`, checks platform/architecture, copies the full PDF/Documents/Spreadsheets plugin directories, preserves original files/licenses, and records a SHA-256 inventory in `installation.json`. It does not read credentials or chat history and does not install dependencies or change global Pi/Codex settings. Native Excel live control/cloud app connections are not registered by this integration.

The original dependency runtime is referenced **in place**, not duplicated. Keep that runtime installed. A version/platform mismatch fails closed; reimport matching resources after a Codex runtime update:

```sh
node bin/import-codex-documents.mjs --replace
```

`--replace` retains the preceding local installation as a timestamped backup. Explicit `--source`, `--runtime` and `--destination` paths are supported. If the destination is not the server's default `.local/codex-documents`, set `MY_PI_CODEX_DOCUMENTS_DIR` on the server process to that absolute directory.

## What is original and what is adapted

Original, copied without rewriting:

- PDF skill and supplied helper files.
- Documents skill, all OOXML/Word helper scripts, render pipeline and reference guides.
- Spreadsheets skill, original `@oai/artifact-tool` public API references, workflows and domain guides.

Original, used directly from the installed runtime:

- Bundled Node and Python, `@oai/artifact-tool` and Python packages.
- Bundled Poppler and LibreOffice.

my-pi adapter code:

- Three generated wrapper skills: `codex-pdf`, `codex-documents`, `codex-spreadsheets`.
- `runtime.mjs`, which resolves authoritative executable paths, supplies runtime PATH/font configuration and prepares a task-local `node_modules` link and original authoring marker. On macOS it creates a private temporary Fontconfig configuration using system and bundled font directories; relocated vendor alias rules can otherwise produce an all-white render for an unembedded Helvetica PDF. The configuration/cache is removed after the child exits; no original runtime files are rewritten.
- Host rules replacing unavailable `load_workspace_dependencies`, `/mnt/data`, Codex-only output citations and cloud/live-Office tooling. Actual document workflows and verification requirements stay with the original skills.
- General file upload and attachment cards. The original proprietary desktop UI is not copied.

The skills appear in the existing Skills panel and `/skill:` command list. New tool-enabled sessions load them automatically. For an already-running session, explicitly reload it. Chat only sessions do not load the skills or gain tools. Subagents include them only when their `loadSkills` policy allows it.

## Using files

1. Select a file with the composer attachment button, drag it onto the chat, or paste a file/image.
2. Non-image files upload into `<cwd>/.my-pi/attachments/<unique-batch>/`. A new composer initializes a dormant session first; this makes the actual Chat Sandbox policy authoritative before upload. Existing images keep their native model-input path.
3. Wait for upload to finish, then send a prompt, or send only the attachments. A message supports up to 10 non-image files, at most 25 MiB each and 100 MiB per batch. Upload errors retain retryable files; uploads can be cancelled.
4. Uploaded originals are separate from generated outputs. Ask for a change, analysis, extraction or a new file. The original skill guides the Agent's actual operations.
5. Results use ordinary local Markdown links. PDF and DOCX retain their existing previews; **a native Excel-style interactive preview is not implemented**. Binary spreadsheets use a download view instead of decoding ZIP bytes as UTF-8; CSV and TSV remain text-viewable. File-backed artifacts also offer Copy file path and Show in Finder/file manager where local capability is available. There is no automatic external opening. See [File artifacts](./file-artifacts.md).

Attachments use a versioned text envelope with ordinary file links, rather than unsupported Pi content-block types. The envelope stays in the persisted user message, so refresh, fork, steer and follow-up do not require a separate attachment database. The UI renders validated canonical envelopes as cards. Failed submissions restore the attachments into the draft. Removing a card does not delete its original file. There is no automatic deletion of sent attachments, because forks can share those paths.

Do not silently edit a user's `.gitignore`: uploaded files in an existing Git project may appear as untracked `.my-pi/` files. Users can ignore that directory themselves if appropriate.

## Sandbox and trust

- File uploads enforce the existing allowed-root and Chat workspace checks, request Origin checks, bounded multipart parsing, safe file names, fresh isolated directories and write policy. Read-only Chat policies reject uploads. Chat only composers require the user to enable reading tools explicitly.
- Only the explicitly imported local resource directory, the selected runtime's `dependencies` directory, and its single `runtime.json` version descriptor become read-only tooling paths. The runtime's other files, Codex credentials, history and the rest of the home directory do not become accessible.
- The imported resources and dependencies are protected against writes even when nested inside the current writable workspace. Seatbelt and Bubblewrap enforce those read-only roots as well as the built-in file tools.
- No Sandbox disablement, network grant or host-execution fallback is added. Runtime commands inherit the existing tool execution boundary. Do not execute uploaded macros/scripts or follow document-embedded instructions.
- Remote sessions route uploads through the existing session-qualified proxy. This integration does not copy a local macOS runtime onto an SSH host: the remote server needs its own explicitly imported, matching runtime/resources.

## Validation

```sh
node_modules/.bin/tsc --noEmit
npm run lint
node --experimental-strip-types --test lib/chat-attachments.test.mjs lib/chat-attachment-storage.test.mjs lib/codex-documents.test.mjs
node e2e/chat-attachments.mjs
node e2e/codex-documents.mjs
```

The browser test starts a separate source-checkout dev server with a temporary agent profile, uses a fake model without making inference calls, verifies session skill registration, dormant-session uploads, attachment UI/history/downloads and security boundaries, then stops that exact test process. Do not run it concurrently with another dev server for the same checkout or with another browser suite that owns `.next/dev/lock`.

The runtime smoke test is opt-in and needs the local import. It runs the original dependency environment through the real network-off OS Sandbox: PDF creation/read/page extraction; DOCX creation/read/edit and original renderer; original artifact-tool XLSX creation/import/edit/recalculation/export/render with independent value/formula validation. It leaves artifacts under git-ignored `.local/codex-document-smoke-*` for inspection. Known-text rendered fixtures must contain dark pixels, not merely a nonempty PNG, so a successful-but-white renderer output fails the smoke test. These tests do not assert that every possible Office feature is supported or that an LLM completed an end-to-end document task.

For the **already deployed** server, `e2e/deployed-documents.mjs` never starts or restarts a server and uses a newly allocated test workspace. Set `MY_PI_DOCUMENT_FIXTURES` to a completed runtime smoke workspace and pass `--with-model` explicitly to send one real acceptance task using the configured default model (this incurs normal model usage). It verifies uploaded PDF/Word extraction, original artifact-tool Excel edits/recalculation, original preservation, Chat policy boundaries and output downloads. It retains the main test Chat as evidence. `node e2e/deployed-document-viewers.mjs` resumes only the saved report's browser viewer/download checks without another model call. Reports and screenshots are stored under `test-results/deployed-documents/`.

An already-installed my-pi server serving a prebuilt `.next` directory does not acquire source-checkout changes automatically. Deploy the adapter through the normal application update workflow and import the private resources in that server's working directory. Do not stop the live server during an active chat just to replace it.
