# MOD-010 — Live Classroom Activities

**Status:** Implemented
**Coupling:** HIGH
**Risk:** HIGH

Teachers open **กิจกรรมสด** under a classroom and choose a published quiz, discussion, poll, word cloud, mystery box, or reaction sprint. The room link is shareable with its roster. Students can also join from their classroom or a linked assigned lesson. The 2D room uses saved gallery appearances, keyboard and touch movement, and a button for each answer area. It supports 50 students and one owning teacher.

The **บทเรียนและกิจกรรม** lists group live sessions by classroom and show the session type and status. Teachers can open the host screen and return to the originating classroom tab.

- A quiz session snapshots the published questions, images, explanations, and points. The host starts one question at a time. Students can see classmates' movement and switch areas. Server-confirmed position selects a choice until the deadline or manual lock. Leaving all answer areas saves a blank. Rejoining restores the last saved choice.
- The quiz timer starts at 30 seconds per question by default. The host chooses 10–120 seconds before creating the lobby. After lock, the app reveals the correct answer, reasoning, and answer counts. Individual scores are private. A completed quiz is practice until the teacher includes it in the gradebook. Joined students receive zero for unanswered questions. Students who never joined have a blank grade.
- Each discussion accepts up to three short text ideas per student. Teachers see authors and may approve or hide any idea. Classmates see approved ideas without author names. The session closes when the teacher publishes a recap. The recap remains in class history and in the lesson if it is still assigned.
- A poll has one question, two to eight text choices, and a 10–120 second timer with a 30-second default. Private buttons store the student's own vote via HTTP and leave avatar movement independent. Walk-to-vote uses Colyseus answer areas. Students can change or clear a vote until the deadline or host closure. The host sees turnout, and classmates see totals and percentages after close. The locked tally stays in class and lesson history and does not count toward grades.
- A word cloud accepts up to three distinct words or phrases of up to 40 characters per student. The count groups whole approved phrases by Unicode normalization, case, and spacing. Teachers review named contributions. The class sees anonymous approved terms with a count list. Closing preserves the cloud and any optional recap. Teachers can hide terms later.
- A mystery box game uses the teacher's list of two to forty Thai surprise messages, with a starter list by default. Students walk within range of a shared box and open one per activity. The claimed box disappears and another appears after a short delay. The server records one private result per student, survives reconnects, and shows teachers the claim count and roster results. The teacher ends the game.
- In candidate draw mode, opening a box enters the student once. The teacher sets a target of 1–50, defaulting to 1. Closing the round draws from active roster entries who opened a box, choosing everyone eligible if fewer entered than requested. The activity shows saved selected names and personal outcomes. The teacher sees the full roster and highlighted selections.
- Each kind has its own stage colors, icon, and visuals. The live arena keeps the touch joystick below the playfield and supports reduced motion for box reveals and avatar movement.
- A reaction sprint is a two-dimensional avatar race. Students move with WASD, arrow keys, or the mobile joystick. A countdown and random pause lead to the Go signal, then students have 15 seconds to cross. Movement before the signal is a false start. Teachers choose **First** or **Last**, defaulting to **Last**, with random tie-breaking. After expiry, students see the winner's name and their own result, and teachers see the winner highlighted in the roster. Late arrivals can watch.
- Teachers can permanently delete one finished/cancelled round or clear all eligible history in the classroom. Active rounds and rounds included in the gradebook are protected; a graded quiz must first be removed from the gradebook. Deletion cascades to that round's participants, answers, ideas, tickets, and game results. Its recap, result link, and student access disappear; the source quiz and lesson remain. Bulk confirmation counts the full classroom history, including items beyond the 100 shown in the list, and stale counts require a fresh review.
- The app checks Gallery's live activity protocol before opening a Mystery Box or sprint. Candidate draws require `live-activity-v5`. If the service is outdated or unreachable, the teacher can retry from the lobby.
- A classroom has one active activity at a time. Teachers can cancel an unfinished session. Quiz trash cancels active sessions and hides history. Restoration restores finished history, and permanent quiz deletion removes sessions and their results. Roster removal cascades to that student's participation, choices, ideas, and game results in that class.

## Code map

- Elysia state, teacher controls, authorization, reveal, scoring, and protected history deletion in `src/routes/live-activities.ts`
- Colyseus admission, movement, and server-validated choices in `gallery-server/src/live-activities.mjs`
- 2D room and host/student workflow in `web/src/LiveActivityPage.tsx`, `web/src/LiveActivityArena.tsx`, and `web/src/LiveActivityLinks.tsx`
- Durable sessions, participants, ideas, choices, tickets, game settings, reaction timing, and private game results in migrations `035_live_activities.sql`, `037_live_polls_word_clouds.sql`, and `040_live_random_games.sql`
- Isolated PostgreSQL verification for sessions, round deletion/cascades, gradebook protection, and classroom ownership with `bun test ./src/live-activities.integration.ts`

## Boundaries

Colyseus holds current avatar positions in memory. PostgreSQL holds deadlines, confirmed selections, ideas, and results. A room reconnect restores persisted activity state. Quiz and recap state refreshes through authenticated HTTP while avatar movement synchronizes via WebSocket on the existing gallery service. Attendance follows the regular focus, visibility, and timetable rules.

**Dependencies** MOD-001, MOD-002, MOD-003, MOD-005, MOD-006, MOD-007, MOD-008, DAT-001, OPS-001
