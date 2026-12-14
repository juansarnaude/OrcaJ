# OrcaJ roadmap

Effort is a rough estimate for one person who knows the code. "Done" means it is in the repository with tests; it
does not mean it has been used on many real projects.

## Done

| Feature | How it works | Limits |
| --- | --- | --- |
| Spring endpoint search (`Ctrl+Alt+E`) | `ripgrep` finds files with a `*Mapping` annotation; `src/endpoints.ts` reads class-level prefix, method mapping, HTTP method and path (several paths and methods, `value`/`path`, comments ignored). Cached per file by size and modification time. | Reads text, not types. A constant in a path (`Paths.X`) is shown as `{Paths.X}`. Meta-annotations (a custom `@MyGet` that is itself `@GetMapping`) are not seen. Functional endpoints (`RouterFunction`) are not seen. |
| Project JDK detection | `src/project-jdk.ts` reads `pom.xml` / `build.gradle`, lists installed JDKs by their `release` file and picks the matching major version. Only when the "Project JDK" setting is empty. | The parent `pom.xml` is not followed: only the one in the project root of the opened file. No match leaves JDT LS on its default. |
| Likeliest bean first | `src/beans.ts` ranks implementation candidates: field name, `@Primary`, `@Qualifier`, bean name. Badges say why. | Does not evaluate profiles or conditions; only orders. |
| File structure (`Ctrl+F12`) | LSP `documentSymbol`, flattened, locals dropped. | Java and TS/Vue depend on what each server returns. |
| Callers (`Ctrl+Alt+H`) | LSP `prepareCallHierarchy` + `incomingCalls`. Flat list of direct callers. | Not a tree: no callers of callers. Needs the project to be analyzed. |
| Recent files (`Ctrl+E`) | List kept in the worker, per workspace. | Lost when Orca stops the worker (idle) or restarts. |
| Module in file search | `moduleOf` shows the Maven/Gradle module (the folder before `src`) in file and endpoint results. | A module is only recognized if the path has a `src` folder. |

## Not done, and why

### One Java server per repository, not per worktree — about 1–2 weeks
Orca creates a worktree per branch, and OrcaJ starts a Java server per worktree (up to 3 live). Sharing one server across
worktrees of the same repository would save memory (about 1 GB each) and the 25–30 s first import per branch.
The risk is real: JDT keys its model by workspace folder, and two branches have different code for the same class names,
so results could come from the wrong branch.
Approach if it is attempted: first measure how many worktrees are open at once in real use; then try one JDT workspace with
the folders of the open worktrees, as separate projects (`workspaceFolders`), and check that `definition` from a file in
branch A never lands in branch B. Needs a test with two worktrees with a deliberately different class.
**Not started: I have no measurement that people open many branches at once.**

### Back ↔ front: from a backend endpoint to the Angular code that calls it — about 2–3 weeks
Match the paths from `endpoints.ts` with the URLs the front uses (`HttpClient.get('/api/orders/' + id)`, template strings,
constants in a service). Approach: index string literals and template literals in `*.ts` services and compare against endpoint
paths with `{id}` turned into a wildcard.
Why it is not done: it matches text, not types; false positives are likely with constants and URL builders, and it needs
the front and the back in the same workspace. Orca opens them as separate repositories, and the plugin only reads the
current workspace. Do the endpoint search and the Angular items below first.

### Angular — about 2–4 weeks
- **HTML ↔ component**: the Vue server is not Angular-aware. Needs the Angular language service (`@angular/language-service`)
  in the web runtime (about 15 more npm packages, pinned by hash) and `.html` templates as an editor type.
- **Selectors, inputs/outputs, pipes**: come with the Angular language service; the work is wiring it and testing on a
  real project (standalone components vs NgModules behave differently).

### Search Everywhere and call hierarchy tree — about 1 week
The pieces exist now (files, endpoints, structure, recent). A single box that mixes them needs ranking across kinds
and a way to tell them apart in the list. The call hierarchy is a flat list today; a tree needs expanding nodes in the picker.

### Maintenance of the original plugin
OrcaJ started from JumpLens. There is no automatic merge. When the original changes: `git fetch upstream`, read the diff, and
cherry-pick what is useful; do not merge, because the layout has diverged (broker, web runtime, library tabs).
Never push to `upstream`.

### Safety items from the audit, still open
- Trust gate for untrusted repositories (H-01/H-02): OrcaJ runs Maven import through JDT, which executes build plugins of the
  project it opens. Same as an IDE; worth a first-run prompt.
- Allowlist for what the language server may read (H-07).
