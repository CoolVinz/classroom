# MOD-004 — Assignments and Classroom Files

**Status:** Implemented
**Coupling:** HIGH
**Risk:** HIGH

## Purpose and behavior

Let teachers create classroom assignments and attach worksheets, and let students with linked accounts submit work directly. Files keep a stable UUID, classroom/student/assignment links, and a separate student submitter identity. Teachers can still upload an STL/OBJ model on a student's behalf.

Students see active assignments, worksheets, their own submissions, and shared files for their confirmed assignment team. They can submit PDF, PNG/JPEG, DOC/DOCX, STL, or OBJ files. An OBJ can include one optional MTL companion for solid material colors. A new version gets its own record. An identical file and OBJ material companion return the original receipt for that student or team. Each student can also keep one current `.blend` working file per assignment, replace or delete it, and download it later; this file is separate from submissions, review status, and marking. Teachers can download and delete the working file from the student's expanded review. Teachers review submitted work grouped by student, with 20 students per page, submission counts, latest-work thumbnails, status, score, and an expandable file list. They can save a private draft score and feedback, then publish or unpublish each student's result separately. Published score, feedback, and maximum-score snapshot are the only assessment fields returned to student APIs. New submissions remain in the file history and flag work as awaiting review without replacing prior marks. Models have an interactive browser preview with orbit controls, fit-to-model framing, and wireframe mode. Assignments can be archived and restored; teacher file deletion requires confirmation.

Each assignment has an editable maximum score (default 100). Scores allow zero and two decimal places; the maximum cannot be lowered below any saved score. Editing a draft does not change the previously published result. Saving records the file UUIDs reviewed; later uploads remain unreviewed until the teacher saves again.

Ungraded work opens at full marks in the teacher's review form. Use **−1** or **+1** to adjust the score or an individual rubric criterion, or type a score with up to two decimal places. Select **บันทึกฉบับร่าง** to save the displayed score.

Teachers may set an optional due date. It is a classroom-local calendar date in Asia/Bangkok; work submitted after the end of that date is accepted and labeled late. **Duplicate assignment** copies its instructions, score limit, rubric, due date, lab/checklist settings, and teacher worksheet files into a new assignment; it does not copy student work or assessments.

An optional rubric contains 1–20 named criteria whose positive point values must sum to the assignment maximum. The teacher assigns a score per criterion; the server computes the total. Criteria lock after assessment starts. Individually published criterion scores are visible to that student; the bulk-publish workflow includes the same breakdown. Existing assessment privacy and review rules still apply.

In **ตรวจงานและให้คะแนน**, **เผยแพร่คะแนนทั้งหมด** previews and releases currently hidden, saved marks across all pages of the active assignment. It skips archived students, students without a saved score, students whose draft has unreviewed work, and students with an existing published mark. Publish revisions to visible marks individually. Students see only their own published result. If eligible students, draft revisions, or the maximum change after preview, confirm a fresh preview.

Only the published score and its published maximum snapshot are included in the class gradebook (MOD-008); private drafts stay in the assignment review screen.

Under **รายงาน → งานที่ยังไม่ส่ง**, teachers can search the active roster for students missing any active file assignments. A submission or model attributed to the student counts, including a teacher upload on their behalf. A group submission covers every active member of the confirmed assignment team. Grades, worksheets, and Blender working files do not clear missing work. Refresh to recalculate from the current roster and file records.

Assignments can select a [Wio Terminal lab preset](REQ-002-wio-terminal-labs.md). The student workspace runs a bounded Arduino subset in a browser worker. Practice checks give immediate feedback without awarding marks. Student `.ino` uploads require an active lab assignment and valid UTF-8 within 16 KiB and the configured file limit. Sketches use the normal private submission, file quota, and marking workflow.

Teachers can view numbered source or run each saved sketch read-only in the Wio simulator from the student’s expanded review. The simulator reads through the existing private content route. Teachers can select and delete several submitted files for one student after confirmation. Each file uses the existing deletion route, so partial failures are reported and remaining failed selections can be retried. Working files and worksheets have their own controls. Deletion preserves scores and feedback.

Assignments can also use **Teachable Machine · จำแนกรูปภาพ**. Under **ฝึกโมเดล**, name 2–6 classes. Use **ถ่ายรูป** for the phone camera or **เลือกรูปฝึก** for existing images. Review the thumbnails and add 5–50 photos per class before training. Test the model with a new photo or the camera, then download the Classroom ZIP or choose **ส่งโมเดล**. Under **นำเข้าโมเดล**, open a Classroom ZIP, a TensorFlow.js ZIP exported from a Teachable Machine Image Project, or a hosted Teachable Machine model link. Teachers open **ทดสอบโมเดล** from the student's submission list and mark it through the existing score and feedback form. [Teachable Machine Image export format](https://github.com/googlecreativelab/teachablemachine-community/tree/master/libraries/image)

In the live model tester, **เปิดกล้อง** prefers the rear camera and falls back to the available camera. Use **กล้องหน้า** or **กล้องหลัง** to switch on supported browsers. Predictions resume from the new camera with the same model.

Teachers can add up to 10 **ลิงก์สื่อการเรียน** per assignment. Students open the links alongside their worksheets. Assignment copies include these links and the grading mode. Access to linked content follows the destination's sharing settings.

Select **ไม่คิดคะแนน** before saving any marks. Ungraded work still accepts files, appears in the missing-work report, and can be reviewed. It has no gradebook column or scoring controls. Existing marks prevent a switch to ungraded.

Use **ลบไฟล์ซ้ำ** to preview and confirm cleanup. Students can clean up their own uploads, current representatives can clean up their team's files, and teachers can clean up within their classrooms. Content fingerprints include OBJ material bytes. Cleanup keeps the earliest readable copy and any files referenced by marking or gallery activity. Older uploads are checked on demand.

## Workflows and rules

- Select **ส่งงานแบบกลุ่ม** and a **ชุดกลุ่ม** when creating a regular file assignment. The option is also available before an existing assignment has student files or marks. Wio Terminal and Teachable Machine remain individual. A group set can still be linked for individual submissions and gallery exhibitions (MOD-007).
- Under **ตรวจงานกลุ่ม**, use **ยืนยันรายชื่อกลุ่ม** to copy the current teams into this assignment. Later regrouping does not change this list. Choose an active **ตัวแทนกลุ่ม** for each team. The teacher can replace the representative without moving files or marks. Students without a confirmed team see a notice.
- Only the current representative uploads final work. Teammates can view and download their team’s shared files. The team shares first submission and late status. Attendance uses the uploader’s identity. Shared work stays in Classroom and does not become a gallery exhibit or replace the latest individual assignment used for gallery entry.
- Review and save one private team draft. Use **ปรับคะแนนรายคน** to override a member’s score or **ใช้คะแนนกลุ่ม** to reset it. Publishing copies the effective results and shared feedback into each member’s existing gradebook record. Republishing keeps manual overrides. A new file requires review and another draft save before publishing again.
- Teachers upload one or more model files for an active student in that classroom.
- Students upload one Blender `.blend` file for their active assignment. The server checks its header (including gzip/Zstandard-compressed headers), stores its bytes unchanged, and returns it as a download. Replacement uses the expected current file UUID and keeps the previous copy until the database update succeeds. Blender files do not appear as submissions, thumbnails, reviewed work, or score evidence. Students should pack external textures using Blender's File → External Data → Pack Resources before moving computers.
- Teacher file routes check classroom ownership. Student routes require a student session and an active linked roster row; students can see worksheets and their own attributed files only. Permanent student removal deletes attributed file metadata and stages stored files for cleanup under the same storage lock used by uploads and individual file deletion.
- An assignment, student, and file must belong to the same classroom. Models belong to an individual student or confirmed assignment team. Worksheets belong to the assignment.
- Submission formats: PDF, PNG, JPEG, DOC/DOCX, STL, OBJ. Working files accept only validated `.blend` files. Teacher and student uploads default to 50 MiB each and 5 GiB total; configured limits are enforced by the server and include working files, OBJ material companions, optimized lesson images (MOD-005), and quiz images (MOD-006).
- An OBJ MTL companion must be UTF-8 text, no larger than 1 MiB, and fit within the same 50 MiB combined upload limit. Its bytes count toward the shared storage quota. The app stores both originals unchanged under generated names and stages/removes them together. Only named solid diffuse `Kd` colors are read; map directives and external material resources are ignored without fetching them. Textures and Blender shader nodes do not transfer.
- Production storage defaults to `/app/uploads`; development defaults to `./uploads`. Container storage must be mounted persistently and backed up separately.
- Content requests check the configured upload directory and file before streaming. Authorized requests receive a clear `404` when an original is missing and a safe `503` when storage is unavailable; existing teacher/student authorization still runs first.
- The preview uses neutral geometry and accepts up to 500,000 triangles, with a 10-second parse limit. Complex models remain downloadable.
- Browser-generated 256 × 192 previews for STL/OBJ and PNG/JPEG files are saved beside originals and reused directly on later visits. New previews are stored as quality-80 WebP; existing PNG previews remain readable. Missing previews are generated lazily when visible; PDF and Word files use document icons. Model thumbnails render one at a time and open the interactive viewer when clicked. A failed thumbnail does not block upload or download.
- Thumbnail read/write routes enforce the same classroom ownership and active student membership as original files. The server validates PNG checksums and decoded dimensions, limits incoming images to 256 KiB, and converts them to WebP with sharp. Thumbnail bytes count toward the total storage quota.
- Saved thumbnail image URLs use the authenticated `/api` routes directly; a saved model preview is displayed without fetching or rendering its original model again.
- Interactive previews share in-progress model downloads with thumbnail generation through the same authorized URL. The worker transfers GLB/glTF geometry and textures as typed buffers, and the preview draws on demand when the view changes.
- Thumbnails share the `/app/uploads/thumbnails` persistent volume. File and student removal stage thumbnails with originals, restore them on database rollback, and let startup reconciliation finish interrupted cleanup.
- Assignment archival hides work from students while preserving associated files. Earlier models and submissions are never replaced by later uploads.
- Removing a student from one classroom removes their files only in that classroom; shared Google accounts and records in other classes remain. Individual-file removal and student removal coordinate with uploads, move stored content to `.deleting` before database commit, restore staged content on rollback, and unlink after commit. Missing physical files do not block record deletion.
- An image model is one private ZIP submission. Classroom validates the topology, labels, and local weight file. The ZIP limit is 25 MiB or the configured file limit, whichever is smaller. Expanded model data is capped at 32 MiB. A hosted import creates a copy of the three model files in a ZIP before submission. Review reads that saved copy.
- Photos and camera frames are processed on-device in a lazy-loaded TensorFlow.js worker. Camera access starts on request and stops on hide or exit. Teachable Machine submissions count as assignment work and use the shared storage quota. Models are identified by their own media type and appear as ML files in review.
- Training uses a fixed MobileNetV2 feature extractor and fits a classifier locally. The browser saves downsized examples and the latest successful model in IndexedDB per student and assignment. Clearing that draft leaves submitted work available to the teacher. Edits require training again before submission. Training stops when the tab hides, the lab closes, or 90 seconds elapse. Submission sends a complete model and class labels without the example photos.
- Student uploads use the same private storage and UUIDs as teacher files. MOD-007 reuses eligible STL/OBJ model/submission records and saved thumbnails for the classroom gallery through its own membership-checked endpoints.
- Each student can keep a private reflection journal per assignment with text and up to five screenshot images per entry. Only the author and the classroom teacher reviewing that student can read it. Journal images use the shared file quota and persistent upload volume; journal entries are not submissions and do not affect assessment or missing-work status (MOD-012).
- For gallery entry, a `model` or `submission` file on the newest active individual-submission assignment counts when the linked student uploaded it. Teacher uploads and Blender working files are excluded. The entry gate reevaluates when a submission is removed or assignment activity changes.

## Dependencies and consumers

**dependencies:** MOD-001, MOD-002, DAT-001, TEC-001

**used_by:** MOD-007, MOD-008

**Code Map:**

```text
UI, assignment limits, due dates, copy, and rubric editor: web/src/ClassroomWork.tsx
Group rosters, representative selection, shared grading: web/src/AssignmentTeams.tsx, src/routes/assignment-teams.ts
Missing work report: web/src/MissingWorkReport.tsx, GET /api/classrooms/:classroomId/missing-work in src/routes/coursework.ts
Teachable Machine assignment training, preview, and inference: web/src/TeachableAssignmentLab.tsx, web/src/TeachableImageLab.tsx, web/src/teachable-image.worker.ts, src/teachable-archive.ts
Wio workspace and interpreter: web/src/WioLab.tsx, web/src/wio-board.ts, web/src/wio-sketch.ts, src/wio-labs.ts
Wio preset migration and tests: src/db/migrations/029_wio_terminal_labs.sql, web/src/wio-board.test.ts
Assessment list, rubric scores, draft/publish controls, and late badge: web/src/AssignmentAssessment.tsx
Thumbnails and job queue: web/src/FileThumbnail.tsx, web/src/thumbnail-jobs.ts
Shared model loading/rendering and OBJ material colors: web/src/model-view.ts, web/src/model-preview.worker.ts, web/src/parse-obj-model.ts, web/src/obj-materials.ts
Interactive model preview: web/src/ModelPreview.tsx
Teacher assignments, files, assessments, due dates, and rubric validation: src/routes/coursework.ts
Assignment duplication: src/routes/assignment-tools.ts
Student submissions, late labels, and published results: src/routes/student-coursework.ts, web/src/StudentPortal.tsx
Student and teacher journals: src/routes/journals.ts, web/src/AssignmentJournal.tsx
Upload, MTL companion, quota and thumbnail validation/storage: src/file-storage.ts
Database: src/db/migrations/002_assignments_files.sql, src/db/migrations/003_student_submissions.sql, src/db/migrations/007_thumbnails_assessments.sql, src/db/migrations/008_thumbnail_media_type.sql, src/db/migrations/047_assignment_deadlines.sql, src/db/migrations/048_rubrics_catch_up_cards.sql, src/db/migrations/049_maintenance_project_journals.sql
Working file kind and per-assignment/student uniqueness: src/db/migrations/009_working_blend_files.sql
OBJ material companion metadata: src/db/migrations/016_obj_material_files.sql
Migration runner: src/db/bootstrap.ts
Tests: web/src/model-view.test.ts, src/file-storage.test.ts, src/student-workflow.test.ts (PostgreSQL integration)
```

## Technical debt and warnings

- Files are stored on the application host. Loss of the VPS or volume loses uploads unless an off-server copy exists.
- Production now has a Coolify volume mounted at `/app/uploads` with `UPLOAD_DIR=/app/uploads`. An audit on 2026-11-02 found 70 file records but no corresponding uploaded contents in the active container; no old container or upload volume remained. Metadata and attribution are preserved, but missing originals must be re-uploaded.
- OBJ textures and browser-side file version history are unsupported; companion MTL files only carry solid diffuse colors.
- Legacy files need an initial visible thumbnail-generation pass; missing originals cannot produce thumbnails. Model thumbnails need browser WebGL; unsupported or complex files keep a fallback.

## Open questions

- What storage capacity and off-site backup schedule will production use?
- The gallery currently loads up to 12 nearby models within a one-million-triangle budget. What additional device-performance targets should be measured before increasing those limits?

## GLB/glTF submissions

Teachers and students can upload one self-contained GLB or embedded glTF 2.0 as a model submission. Blender’s glTF Binary (.glb) export packs model data and textures into one file. Embedded PNG, JPEG, and static WebP textures are supported, including `EXT_texture_webp`. Validation checks resource references, image types, and the 16-million-pixel combined limit before registration. External buffers and images, animated WebP, Draco, Meshopt, and KTX2 are rejected. Classroom stores the original bytes and uses the shared worker for previews, thumbnails, and the gallery.
