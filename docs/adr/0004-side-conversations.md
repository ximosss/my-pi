# Temporary side conversations

`/side [prompt]` and its `/btw [prompt]` alias create a temporary, independent
fork of the main session's active branch. The main session is neither mutated nor
replaced and may continue running alongside the fork.

A side fork is backed by a normal Pi JSONL file while it is open because the
existing AgentSession, SSE, approval, and recovery paths require a session id and
file. It carries a `my-pi:side-relation` custom entry identifying its source. The
session scanner classifies this relation separately so side forks never appear in
Projects or Recents. Closing the side-panel tab aborts any active turn, destroys
the wrapper, and deletes the temporary file. If the browser reloads before close,
the hidden side fork is restored beside its source so it can still be closed
cleanly.

The fork inherits the selected branch context, Project or Recent membership,
cwd/worktree, model, thinking level, and effective tools. A model-visible
`my-pi:side-boundary` custom message separates inherited reference history from
new side instructions. The UI renders that message as a compact boundary card
rather than exposing its control prompt.

Side sessions use a fresh runtime wrapper, so temporary approval grants do not
carry over. The reserved subagent control tools (`Agent`, `get_subagent_result`,
and `steer_subagent`) are excluded whenever a side session is opened or restored.
Side sessions cannot create another side session, hand off, clone, rename, edit
inherited prompts, or navigate inherited branches.

The first implementation is desktop-only and reuses the resizable right panel.
Only one side conversation may be open in a browser workspace at a time.
