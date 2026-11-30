# OpenWeb Studio — starter pack v0.2
30 November 2026

This pack records the owner's confirmed product direction and provides a proposed technical baseline for a local proof of concept. No implementation or testing has been performed. The old v0.1 files are superseded.

## Files
- DESIGN_BRIEF.md — product, UX, architecture, data, privacy, publishing and acceptance criteria.
- DECISIONS.md — owner decisions, open choices, provisional defaults, licence review and decision gates.
- CLAUDE_CODE_PROMPT.md — read-only kickoff and conditional implementation instructions.

## Start development
1. Extract all files into the root of a private/local project directory (preserve any existing source). For an existing repository, review changes before replacing old specifications.
2. Open a terminal in that directory. With Claude Code installed, run `claude --permission-mode plan` (verify available options with `claude --help` if needed).
3. Paste: “Read START_HERE.md, DESIGN_BRIEF.md, DECISIONS.md and CLAUDE_CODE_PROMPT.md in full. Follow the kickoff prompt. Begin with read-only environment discovery and the technical implementation plan. Do not write code or install anything yet. Distinguish confirmed decisions from provisional defaults and open questions. Return only blockers that genuinely require my decision.”
4. Review the concrete plan, authorise any needed installations and approve implementation. Then start the technical proof in normal permission mode.
5. Review actual test evidence at the end of each stage. Do not release code publicly, purchase services or deploy until separately approved.

## First goal
Prove one complete path: local visual edit → real Holochain private persistence → restart/offline save → portable backup → static export → explicit public release → second agent observes release → independent static hosting remains reachable after author conductor stops.

No audience, licence, governance or packaging OS selection is necessary before read-only discovery. Environment limitations can block execution. Desktop packaging follows proof, ahead of browser-only authoring. All public network tests should use an isolated test network with synthetic data.
