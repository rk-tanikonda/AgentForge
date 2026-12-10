# Build diagnosis

Open the [AgentForge workbench](https://agentforge-reliability-lab.vercel.app), or open `/diagnose` on the self-hosted app.

1. Upload a repository ZIP, a folder, or relevant files. You can also paste a Dockerfile and the first build or runtime error.
2. If there are several Dockerfiles, select the one used to build the image. The context defaults to the repository root. Change **Build context** when Docker was invoked from a subdirectory.
3. Click **Analyze build**. Findings show the relevant log lines, what caused the failure, and how to verify a repair.
4. Inspect **Changes**, **Original**, and **Proposed** in the Dockerfile review. Download either file or save the diagnosis report. Build and run the proposed image in your normal test environment.

The browser uses deterministic diagnostics for supported failure patterns. It can propose scoped changes for npm lockfile failures, local and multi-stage COPY paths, entrypoint permissions, Node.js version constraints, Python PostgreSQL build dependencies, and explicit Uvicorn loopback binding. Plain-text and JSON-line logs can also surface runtime and availability clues. A partial input may produce a diagnosis without an edit. When a supported project manifest is available without an original Dockerfile, the app can produce a starting file labeled **Suggested Dockerfile**.

Analysis happens on the device. The hosted workbench has no file upload API and does not run a repository or build an image. Privacy filters skip common credential files and redact known token forms from displayed evidence. Original and proposed Dockerfile downloads retain their text; review their contents before sharing. Results remain in the current page unless downloaded.

## Guided practice

The four challenges cover a missing npm lockfile, a wrong build-context path, a wrong multi-stage artifact path, and a non-executable entrypoint. Each includes a synthetic repository and logs, two hints, a diagnostic question, and an evidence-backed answer. Correct diagnoses earn mastery and 100 XP per case, stored locally in the browser.

The original and generated Dockerfiles were verified against Docker with networking disabled for build steps and containers. Each original reproduced the intended build or startup failure and each fixed fixture built and started.
