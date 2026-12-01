# MOD-005 — Shareable Lesson Library

**Status:** Implemented
**Coupling:** HIGH
**Risk:** HIGH

## Purpose and behavior

Teachers create reusable lesson pages with ordered text, image, and YouTube blocks, or choose a full-page HTML/CSS/JavaScript editor when creating a page. Each teacher owns their lesson library. Published pages have a stable link. New lessons are private and reach students through assigned classrooms. When a student is already signed in, the reader includes the existing scheduled attendance tracker.

## Workflows and rules

- Teachers create and edit a private draft, preview it, and publish the saved content. Publishing saves the current editor state and switches the public snapshot in one database transaction.
- Draft changes do not replace the current public snapshot. Teachers can unpublish a page, which makes its reader and images unavailable; publishing it again reuses its link.
- The editor mode cannot change after creation. Custom lessons have HTML, CSS, and JavaScript source tabs, an explicit run/restart/stop preview, and a 1 MiB combined UTF-8 source limit. Full HTML documents and optional separate CSS/JavaScript are supported.
- **สร้างชุดบทเรียนด้วย AI** copies a prompt and imports one `classroom-lesson-pack` version 1 object. Its `lesson` has `title`, `html`, optional `css`, `javascript`, and `framework` (`none` or `bootstrap`). Its `quiz` and `worksheet` use their standalone JSON formats. The complete paste is limited to 1 MiB of UTF-8 and can be plain JSON or one Markdown JSON fence.
- The **Lesson + Wio Lab** template adds a `lab` preset and instructions to the same format. A Wio pack may include an optional quiz and worksheet. Preview shows the lab settings, and import saves them in the private lesson draft. Publishing snapshots the settings for future classroom assignments. See [Wio Terminal labs](REQ-002-wio-terminal-labs.md).
- Lesson pack review shows code as text. One transaction creates the included drafts and adds a quiz button when a quiz is included. Review the code using **Run Preview** in the editor. Publish and assign content using the existing classroom workflows, then attach the worksheet from its classroom round.
- Custom-code lessons offer None (default) or Bootstrap 5.3.9 CSS + JavaScript. The optional `framework` code-block field is saved with draft/published JSON snapshots; older snapshots without it use None. Preview and public readers inject the same pinned jsDelivr assets with verified SRI, before lesson code, under the existing CSP. Teachers should not import Bootstrap again when selected; their separate CSS is applied afterward. No migration or installed dependency is required. CDN access is required; Tailwind/daisyUI are deferred.
- Published title and content snapshots stay together. Editing a custom lesson does not change its public title or code before publish.
- In the HTML tab, **แทรกรูปภาพ** adds an editable `<img>` at the cursor. Choose an existing lesson image, upload a picture, or paste a screenshot. **เปลี่ยนรูปภาพ** changes the `src` under the cursor and preserves other attributes. Edit `srcset` and `<picture>` manually. CSS and JavaScript tabs insert image references in their respective syntax.
- When Drive is configured, either editor can add or replace an image using its Drive file link. The original lives directly inside the configured private folder. Classroom checks folder membership and download permission each time it retrieves the image, and uses the same lesson access rules to serve it. Legacy public lessons must be assigned to a classroom before they can publish a Drive image. See OPS-001.
- In the lesson library, **รูปภาพบทเรียน** lists the teacher's images with their source, lesson, assigned classrooms, and saved draft or published usage. Search by filename or lesson title and filter by class or unassigned lessons. Remove an unused upload to free storage, or remove an unused Drive reference to leave the original in Drive. Images used in a saved snapshot or held in the trash cannot be deleted individually.
- Code uses `lesson-image://<uuid>` markers for both sources. The server derives and validates referenced images. A saved draft and published snapshot can refer to different images.
- Custom code runs only in a sandboxed iframe with an opaque origin. A fixed CSP permits inline scripts/styles and selected CDN, font, image, and YouTube hosts, while blocking app API connections, forms, popups, and top-level navigation. Scripts can still navigate their own frame. Uploaded images are resolved to data URLs before the source enters the frame. The server never executes or serves source as same-origin HTML.
- Content is structured data. Text is rendered as text; only validated YouTube video IDs are used to construct privacy-enhanced embed URLs. Video players load after the reader clicks.
- Uploaded lesson pictures are decoded with `sharp`, bounded to 40 megapixels, resized within 1920 × 1920, stripped of metadata, and stored as WebP at quality 80.
- Uploaded images use the shared `/app/uploads` volume, configured per-file limit, and 5 GiB shared quota. Drive files stay on Drive and are limited to 10 MiB or the configured upload limit, whichever is smaller. Classroom optimizes Drive pictures in memory and stores no copy on disk. Unreferenced lesson images outside the trash are eligible for cleanup after 24 hours.
- Every draft save and publish checks an expected revision. Conflicting edits return 409 and leave the editor's content intact.
- After publishing, select one or more owned classrooms under **ห้องเรียนที่ได้รับบทเรียน**. Active students find the lesson under **บทเรียน** on their dashboard. A stable link selects the sole eligible classroom or asks the student to choose one.
- **บทเรียนและกิจกรรม** groups learning items by classroom on the teacher and student dashboards. Teachers can open a lesson with the relevant classroom selected. Their list also includes assigned lessons that are currently unpublished.
- Previously published lessons retain public access until first assigned. Assignment permanently restricts the link to assigned students, even if the teacher later removes every classroom. Unpublishing or trashing keeps the assignments and hides the page until it is available again.
- Published image reads check the same access as the page and require the current snapshot to reference the image. Teacher image routes require lesson ownership.
- Each assigned classroom can embed one active Wio assignment below the lesson content. Teachers can create or attach it from the lesson editor. Assigning a published Wio pack creates and attaches its assignment unless the teacher chooses an existing one. Unassigning or detaching preserves all coursework.
- A classroom worksheet round can appear below either lesson format. It shares the same attempt as the activity list. Removing a classroom assignment detaches the worksheet without removing its scores. See MOD-009.
- An active live room or finished recap can appear below either lesson format when the teacher links the session to an assigned lesson. The link stays in the parent reader and checks classroom membership. See MOD-010.
- Teachers may attach quiz buttons to draft and published snapshots. Their label and quiz ID publish atomically with the lesson, and buttons render in the parent reader outside a custom-code iframe. Opening a button requires student Google sign-in and an eligible round. Assigned lesson links scope the rounds to the classroom in which the student opened the lesson. See MOD-006.
- Teachers can move a lesson to trash and restore it with the same public link and publication state. A trashed lesson and its images are unavailable publicly; its saved drafts and referenced images remain stored. Permanent deletion requires the exact title and removes its images, but does not delete linked quizzes. Trashed quiz buttons stay in lesson snapshots and are hidden until quiz restoration; permanent quiz deletion removes those buttons and bumps affected lesson revisions.
- The teacher library has an explicit trash view. Trash does not expire automatically; retained image metadata continues counting toward shared storage.
- Published source is visible to eligible readers. Legacy public links can be opened by anyone with the link. Never include secrets.

## Dependencies and consumers

**dependencies:** MOD-001, MOD-003, MOD-006, DAT-001, TEC-001, OPS-001

**used_by:** MOD-009, student dashboard

**Code Map:**

```text
Teacher UI and source editor: web/src/LessonLibrary.tsx, web/src/LessonClassAssignments.tsx, web/src/CodeLesson.tsx
Image picker and cross-class manager: web/src/LessonImagePicker.tsx, web/src/LessonImageManager.tsx
Public reader and content blocks: web/src/PublicLessonPage.tsx, web/src/LessonContent.tsx
Sandbox document and image markers: web/src/code-lesson.ts
Attendance on public lesson pages: web/src/StudentAttendance.tsx
Teacher, student, and legacy public APIs: src/routes/lesson-pages.ts
AI lesson pack: web/src/AiImportPanel.tsx, src/lesson-pack-import.ts, POST /api/lesson-packs/import
Storage quota, startup recovery, and Google Drive reads: src/file-storage.ts, src/lesson-images.ts
Migrations: 010_lesson_pages, 011_lesson_code, 012_quiz_builder, 013_recoverable_trash, 027_classroom_lessons_worksheets, 030_lesson_wio_labs, 032_lesson_drive_images
Frame policy: src/content-security-policy.ts, src/server.ts
Routing and deployment: src/server.ts, web/src/App.tsx
Tests: src/student-workflow.test.ts (isolated PostgreSQL integration), web/src/code-lesson.test.ts
YouTube URL validation: web/src/youtube-url.ts, web/src/youtube-url.test.ts
```

## Technical debt and warnings

- Public links can be shared beyond the intended class. Unpublishing prevents future page and image requests but cannot recall content already copied or downloaded.
- Many or large code lesson images can use substantial browser memory because the preview embeds them in its isolated document; keep uploaded preview images small.
- Replacing a file in Drive can change the published lesson image without republishing. Moving, deleting, or restricting that file can make it unavailable until access is restored.
- Lesson JavaScript and approved third-party resources can consume browser resources. Publish only code you trust, and never include secrets.
- Lessons depend on YouTube playback and network access. Embedded videos may be unavailable if blocked by the video owner, Google Workspace, or school network.
- Lesson quiz buttons point to existing quiz rounds but do not embed question content; see MOD-006.
- Lesson completion records and video uploads are not implemented.
- Permanent deletion cannot be undone. Failed filesystem cleanup is reported and reconciled at startup.

## Open questions

- OPEN QUESTION: Should teachers see per-student lesson reading or completion history?
