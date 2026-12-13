# create-nanostack

Install [Nanostack](https://github.com/garagon/nanostack) skills for Claude Code, Cursor, OpenAI Codex, OpenCode and Gemini CLI.

## Get started

```bash
npx create-nanostack
```

Type `y` at the Nanostack prompt to install or refresh skills for the agents it detects. Press Enter to cancel. If input or output is redirected, the CLI prints help without installing.

If npm first asks to download `create-nanostack`, that prompt is separate from installing the skills.

Open a new agent session and choose `nano-run` to set up your project. For a specific task, use `nano-think` to refine an idea, `nano-feature` to implement a change, or `nano-review` to review a diff. Your client may show a slash command or a name like `nanostack:nano-review`.

## Commands

```bash
npx create-nanostack install   # Install or refresh without the CLI prompt
npx create-nanostack update    # Update a CLI installation
npx create-nanostack doctor    # Check the installation without running setup
```

`doctor` checks the skills declared by your installed version of Nanostack, including configured aliases. It reports missing or mismatched files and exits with a nonzero status when a check fails. Older installations can still use `think`, `feature` and `review`.

For a manual Git installation, `doctor` reads the checkout location saved by setup. To update that installation, run `bin/upgrade.sh` from the checkout.

The file check cannot tell whether an editor has loaded a skill. Use the agent's skill menu to confirm discovery. For project hooks, run `nano-doctor` in the agent. [Protection depends on the client](https://github.com/garagon/nanostack#what-enforces-on-which-agent).

## Legacy Codex recovery

If `doctor` reports that `SKILL.md` or `AGENTS.md` links to itself, an older Codex-only install used the same folder for the checkout and the links. The CLI leaves your files alone.

In that checkout, inspect `git status --short` and `ls -l AGENTS.md SKILL.md`. Back up your work. Only if those files are self-referencing links with no work to keep, restore the affected links from the checked-in files. For example, if both are affected, use `git restore --worktree -- AGENTS.md SKILL.md`. Retry the update, then run `doctor`.

## Requirements

Node.js 18 or later, Git, Bash and [jq](https://jqlang.github.io/jq/). Use macOS, Linux or WSL.

## License

[Apache 2.0](LICENSE)
