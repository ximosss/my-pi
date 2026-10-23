# Skill enablement scopes

Pi Web separates a skill's **installation source**, **enablement policy**, and
**model auto-discovery** metadata.

## Settings

- **Global defaults**: on/off for each discovered skill.
- **Current project**: inherit global (default), explicitly enable, or explicitly
  disable. The detail pane shows the effective policy for the current project.
- **Advanced / Allow model auto-discovery**: the existing
  `disable-model-invocation` frontmatter control. This still edits the source
  `SKILL.md`, so it affects every project sharing that file. Turning it off hides
  the skill from the system prompt but leaves manual `/skill:name` invocation
  available **if the skill is enabled**.

Scope settings do not move, copy, uninstall, or edit skill files. A project-local
skill never becomes discoverable in unrelated projects merely because its global
policy is enabled.

## Persistence and identity

`<getAgentDir()>/pi-web-skill-policy.json` is a versioned, private, atomically
written user-side file:

```json
{
  "version": 1,
  "global": { "file:/path/to/skill/SKILL.md": false },
  "projects": {
    "/path/to/project": { "file:/path/to/skill/SKILL.md": true }
  }
}
```

No policy entry means globally enabled, with no project override. Restoring
inheritance removes the override. Project paths are canonicalized, including
realpath and Windows case normalization. Project identity comes from
`resolveProject()`, matching Pi Web's project grouping: linked worktree roots
share the main project's identity; separately grouped subdirectories retain
their own identity.

Global/path skill identities use canonical source paths rather than names.
Project-local identities include the project identity and cwd-relative source
path so equivalent resources across linked worktrees share policy, without
colliding with same-name skills in unrelated projects. Moving a source file may
require configuring it again. Installation/update behavior is unchanged.

Malformed or unsupported policy files report errors instead of silently
resetting user choices or enabling resources.

## Loading and lifecycle

`lib/skill-policy.ts` supplies a `withSkillPolicy()` ResourceLoader adapter.
Both ordinary session creation/restoration in `lib/rpc-manager.ts` and initial
built-in subagent creation in `lib/subagent-runtime.ts` wrap the SDK loader after
service creation, before constructing the AgentSession.

The adapter filters the SDK's **enriched `getSkills()` result**, the same view
used by the management catalog. Do not move this filter into `skillsOverride`:
that callback runs before the SDK enriches source metadata. In particular,
project `.agents/skills` and project-configured paths can still have temporary
scope there, which would turn a saved `project:<root>:<relative-path>` key into
a different `file:<absolute-path>` key and silently ignore disable policies.
Keeping both consumers after enrichment preserves existing saved identities.

The adapter snapshots the saved policy at construction and successful reload.
Its enriched, filtered skill list supplies both model descriptions and skill
command expansion. All other resource methods delegate to the underlying SDK
loader, including extension-added resources and project-trust-aware reload.

The filter only removes already discovered skills: it cannot bypass project
trust, Chat-only mode, or a subagent's `loadSkills: false`. The settings API uses
an unfiltered management catalog so disabled skills can still be re-enabled;
mutations accept only resources discovered in an authorized cwd.

Settings saves leave running and already loaded sessions unchanged. New sessions
use the saved policy; existing sessions must explicitly reload. Reload cannot
remove skill instructions already present in conversation history.

This is a resource-loading preference, not an access-control boundary: ordinary
file tools or third-party extensions may still read skill files.

## Verification

```sh
node --experimental-strip-types --test lib/skill-policy.test.mjs app/api/skills/route.test.mjs
node_modules/.bin/tsc --noEmit
```

Tests cover global/project precedence, restoring inheritance, project isolation,
source and symlink identities, worktree sharing, malformed settings, authorized
API mutation, SDK reload filtering, source preservation, and manual-only metadata.
Real SDK regressions cover management-originated keys for project `.agents/skills`,
`.pi/skills`, and custom settings paths, plus an end-to-end management API disable
followed by runtime reload for both global and project settings.
