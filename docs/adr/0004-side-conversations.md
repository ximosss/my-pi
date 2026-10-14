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
new side instructions. The inherited history and boundary remain available to
the model but are filtered out of the side panel: an unprompted side conversation
starts visually empty, and a prompted one displays only its own prompt and reply.

Side sessions use a fresh runtime wrapper, so temporary approval grants do not
carry over. The reserved subagent control tools (`Agent`, `get_subagent_result`,
and `steer_subagent`) are excluded whenever a side session is opened or restored.
Side sessions cannot create another side session, hand off, clone, rename, edit
inherited prompts, or navigate inherited branches.

The first implementation is desktop-only and reuses the resizable right panel.
Each main session may have one side conversation open in a browser workspace.
Switching main sessions shows the matching side while preserving other sessions'
side tabs; closing a side only deletes that side's temporary fork.
