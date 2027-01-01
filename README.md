# Repo Assistant

A small, read-only maintenance assistant for public software repositories. Identify common project hygiene gaps and generate a prioritized, actionable report without requiring a cloud account.

**Status:** experimental v0.1.0. Contributions and feedback are welcome.

## Quick start

Requires Python 3.10+; no Python packages to install.

```bash
python repo_assistant.py .
python repo_assistant.py /path/to/repository --output report.md
python repo_assistant.py /path/to/repository --format json
```

On Windows, use `py -3` instead of `python` if necessary. Run from the directory containing the script, or provide its full path.

## Features

- Checks for basic maintenance documents, conventional tests, GitHub Actions and .gitignore.
- Flags possible broken relative links in Markdown documentation.
- Produces Markdown or JSON with priorities and stable finding codes.
- Never executes project code, changes repository files, or creates GitHub issues.
- Writes reports only when requested and refuses to overwrite existing files.

## Optional local AI

If Ollama is already installed and running, with a model downloaded, use:

```bash
ollama list
python repo_assistant.py . --ollama-model YOUR_INSTALLED_MODEL
```

Only issue codes, generic finding labels, priorities and a file count are sent to the local Ollama server. Source code, filenames and repository name are not sent. If the model is offline the normal report is still returned. Model recommendations are untrusted suggestions; review them yourself.

## Limitations

This is a heuristic audit, not a vulnerability scanner. It does not inspect test quality, verify licenses, parse all Markdown syntax or verify external URLs. Repositories with unusual layouts may trigger false positives. The audit caps traversal at 20,000 files and reads up to 100 Markdown files of at most 256 KiB each. Symlinks are skipped. Do not run against directories that untrusted processes can modify concurrently.

## Testing

```bash
python -m unittest discover -s tests -v
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and [SECURITY.md](SECURITY.md) for security reporting. Licensed under [MIT](LICENSE).
