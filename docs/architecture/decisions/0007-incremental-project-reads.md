# 7. One source of Task changes and independent read models

December 2026. The public kernel and HTTP contracts stay stable. Markdown is authoritative. An index, a sidebar file or a missing page revision can always be replaced by a fresh read.

## Ownership

The composition point in `modules/lines/service/readers.js` gives each reader explicit inputs. Code implementing queries has no access to launching, stopping or writing a Task. The existing service forwards callers during migration. The architecture tests guard against adding these readers back to the shared prototype.

| Consumer | Inputs and state |
| --- | --- |
| Project page | `line-view.js` owns startup previews and a bounded response history. A Task write or an inventory change invalidates a provisional page, even during hydration. |
| Task table | `task-snapshot.js` certifies Markdown inputs. `task-changes.js` and `task-index.js` track verified inventory positions. `task-table.js` compares owners, sessions, linked outputs and other row dependencies. |
| Project list | `sidebar.js` derives compact rows from immutable Tasks. Renames and pins on the project come from the current registry. Only the last six archived rows are displayed. Ambiguous references are checked across the entire archive. |
| Task detail | `task-details.js` reads the requested Markdown and Work details. `detail-files.js` indexes an immutable file array once by owner and by path. An untrusted fast open verifies that Task's folders and links. |
| Run progress | `run-updates.js` takes one local owner list per read. Token summaries are keyed by run, evidence identity and revision. Eviction of an old progress signature forces a complete answer. |
| Files | `summaries.js` supplies references and semantic keys. `file-table.js` derives classified files. `shelf.js` owns browsing, hydration, invalidation and publication. |

Task review and question dismissal live with Task actions. Linking and unlinking Canvas documents live with Canvas commands. Local and Cloud views call the same delta function in `modules/projects/state-delta.js` with separate histories. Filtering for Cloud still occurs before the delta calculation.

## Freshness and recovery

- The legacy two-file check can use a clean, complete watched inventory. A certified append carries a negative result only when no changed path could be a legacy file. Incomplete, dirty and unwatched lists still use direct directory discovery.
- A named write enters the folder journal once. Writing an orchestration decision also changes in-memory state. That second notification preserves the journal on watched folders. Polling-only folders retain their full refresh.
- Number allocation verifies file identity and timestamps before reusing header bytes. The first 4096 bytes have the same interpretation on both paths. An exclusive reservation on disk still determines which process gets the number.
- The file model tracks claims including missing outputs, competing owners and grouping. A single writer consumes a baseline between await points. Incomplete inputs, incompatible order, a divergent build or an ambiguous change can force a full rebuild. Unchanged rows retain identity.
- A complete SQLite shelf applies a small edit only when its published rows and the database version still match. Equal-time order must be reproducible. Reopening the database, a concurrent writer, or a lost baseline forces replacement.
- Startup and sidebar caches are written in chunks through a temporary file. Overlapping sidebar writes retain the newest pending revision. The writer stops when no snapshot is pending and has no idle timer.
- The scalar revision, inventory checks, ordering, summary membership and transfer of a complete list can still take time proportional to project size. A small update does not imply a constant-time HTTP response.

## External edits and startup

Named Task events reach the existing per-project event bus after they enter the journal. It coalesces notifications for 80 ms. There is no new polling interval. With clients connected, stamps on our own writes suppress delayed echoes. The journal, bounded verification deadline and full recovery remain active without subscribers. A delayed backup under `.history` can advance the Cloud-only inventory cursor without renewing its deadline. Ambiguous notifications still require reconciliation.

The Code map renderer loads on first use. The Projects policy allows only the fixed style blocks of the board and the three diagrams. `test/platform/server-security.test.js` checks the digests against renderer sources without importing the layout engines on startup.

## Verification

`test/lines/task-replay.test.js` replays real list patches and compares them with an independent reader. `test/lines/file-table.test.js` checks file ownership, mixed edits, SQLite publication, interruptions and fallback. `test/lines/task-readers.test.js` checks isolated view contracts. See [performance measurements](../performance.md) for the integrated acceptance command.
