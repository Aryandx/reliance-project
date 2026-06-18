/**
 * techLeadIntern.routes.js
 * ─────────────────────────────────────────────────────────────────────────────
 * DROP INTO:  backend/routes/techLeadIntern.routes.js
 *
 * MOUNT IN app.js (add this one line):
 *   app.use(
 *     "/api/intern-tracker",
 *     <INSERT YOUR AUTH MIDDLEWARE>,       // e.g. authMiddleware / verifyToken
 *     require("./routes/techLeadIntern.routes")
 *   );
 *
 * PLACEHOLDERS — search for every <INSERT ...> tag and replace once:
 *   <INSERT PATH TO YOUR INTERN MODEL>      Line ~30
 *   <INSERT PATH TO YOUR USER MODEL>        Line ~31
 *   <INSERT PATH TO YOUR ASSIGNMENT MODEL>  Line ~32
 *   <INSERT PATH TO YOUR STANDUP MODEL>     Line ~33
 *   <INSERT PATH TO YOUR MILESTONE MODEL>   Line ~34
 *   <INSERT PATH TO YOUR REVIEW MODEL>      Line ~35
 *   <INSERT YOUR SSO ID FIELD>              Line ~44  (used throughout file)
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

const express = require("express");
const router  = express.Router();

// ─── STEP 1: Update these paths to your project's model locations ─────────────
const Intern     = require("<INSERT PATH TO YOUR INTERN MODEL>");
// e.g. require("../models/Intern")  |  require("../../db/schemas/intern.schema")
const User       = require("<INSERT PATH TO YOUR USER MODEL>");
const Assignment = require("<INSERT PATH TO YOUR ASSIGNMENT MODEL>");
const Standup    = require("<INSERT PATH TO YOUR STANDUP MODEL>");
const Milestone  = require("<INSERT PATH TO YOUR MILESTONE MODEL>");
const Review     = require("<INSERT PATH TO YOUR REVIEW MODEL>");
// ─────────────────────────────────────────────────────────────────────────────

// ─── STEP 2: Set your SSO's employee ID field name ───────────────────────────
// This is the field your auth middleware puts on req.user that holds
// the employee's unique company ID (used to look them up in MongoDB).
// Common values: "employeeId" | "eid" | "empCode" | "id" | "sub"
const SSO_ID = (user) => user["<INSERT YOUR SSO ID FIELD>"];
// e.g. const SSO_ID = (user) => user.eid;
// e.g. const SSO_ID = (user) => user.employeeId;
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Role guard middleware.
 * Role strings match your WorkspaceRoute.tsx: "Intern", "Tech Lead", "Buddy", etc.
 */
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: "Unauthenticated" });
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ error: `Requires role: ${roles.join(" or ")}` });
  }
  return next();
};

/** Async wrapper — catches promise rejections and passes to Express error handler */
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// ════════════════════════════════════════════════════════════════════════════
//  INTERN ROUTES   (role = "Intern")
// ════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/intern-tracker/intern/me
 * Intern's own profile + their Assignment (manager / TL / buddy names populated)
 */
router.get("/intern/me", requireRole("Intern"), wrap(async (req, res) => {
  const intern = await Intern.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!intern) return res.status(404).json({ error: "Intern profile not found" });

  const assignment = await Assignment.findOne({ internId: intern._id })
    .populate("managerId",  "name email")
    .populate("techLeadId", "name email")
    .populate("buddyId",    "name email")
    .lean();

  return res.json({ intern, assignment: assignment || null });
}));

/**
 * GET /api/intern-tracker/intern/standup/today
 * { submitted: boolean, standup: Standup | null }
 */
router.get("/intern/standup/today", requireRole("Intern"), wrap(async (req, res) => {
  const intern = await Intern.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!intern) return res.status(404).json({ error: "Intern profile not found" });

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const standup = await Standup.findOne({ internId: intern._id, date: today })
    .populate("buddyId", "name")
    .lean();

  return res.json({ submitted: !!standup, standup: standup || null });
}));

/**
 * POST /api/intern-tracker/intern/standup
 * Body: { yesterday: string, today: string, blockers?: string }
 * One standup per calendar day — upserts if submitted twice in same day.
 */
router.post("/intern/standup", requireRole("Intern"), wrap(async (req, res) => {
  const { yesterday, today: todayText, blockers } = req.body;
  if (!yesterday?.trim()) return res.status(400).json({ error: "'yesterday' is required" });
  if (!todayText?.trim()) return res.status(400).json({ error: "'today' is required" });

  const intern = await Intern.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!intern) return res.status(404).json({ error: "Intern profile not found" });

  const assignment = await Assignment.findOne({ internId: intern._id }).lean();
  if (!assignment?.buddyId) {
    return res.status(400).json({ error: "No buddy assigned yet — ask your Tech Lead to assign one" });
  }

  const todayDate = new Date();
  todayDate.setHours(0, 0, 0, 0);

  const standup = await Standup.findOneAndUpdate(
    { internId: intern._id, date: todayDate },
    {
      $set: {
        internId:    intern._id,
        buddyId:     assignment.buddyId,
        date:        todayDate,
        yesterday:   yesterday.trim(),
        today:       todayText.trim(),
        blockers:    blockers?.trim() || "",
        submittedAt: new Date(),
        slaStatus:   "PENDING",
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  // ── Optional integrations (uncomment if your team has these) ─────────────
  //
  // Mark attendance PRESENT:
  // const Attendance = require("<INSERT PATH TO ATTENDANCE MODEL>");
  // await Attendance.findOneAndUpdate(
  //   { internId: intern._id, date: todayDate },
  //   { status: "PRESENT", source: "STANDUP", standupId: standup._id },
  //   { upsert: true }
  // );
  //
  // Notify buddy on blockers:
  // if (blockers?.trim()) {
  //   const Notification = require("<INSERT PATH TO NOTIFICATION MODEL>");
  //   await Notification.create({
  //     userId: assignment.buddyId,
  //     body: `${intern.name} reported a blocker: "${blockers.trim()}"`,
  //     type: "SYSTEM",
  //   });
  // }
  // ─────────────────────────────────────────────────────────────────────────

  return res.status(201).json({ standup });
}));

/**
 * GET /api/intern-tracker/intern/standups
 * Paginated standup history. Query: ?page=1&limit=20
 */
router.get("/intern/standups", requireRole("Intern"), wrap(async (req, res) => {
  const intern = await Intern.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!intern) return res.status(404).json({ error: "Intern profile not found" });

  const page  = Math.max(1, parseInt(req.query.page)  || 1);
  const limit = Math.min(50, parseInt(req.query.limit) || 20);

  const [standups, total] = await Promise.all([
    Standup.find({ internId: intern._id })
      .sort({ date: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Standup.countDocuments({ internId: intern._id }),
  ]);

  return res.json({ standups, total, page, limit, pages: Math.ceil(total / limit) });
}));

/**
 * GET /api/intern-tracker/intern/progress
 * Milestones + summary counts { total, completed, inProgress, pending }
 */
router.get("/intern/progress", requireRole("Intern"), wrap(async (req, res) => {
  const intern = await Intern.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!intern) return res.status(404).json({ error: "Intern profile not found" });

  const milestones = await Milestone.find({ internId: intern._id }).sort({ dueDate: 1 }).lean();

  return res.json({
    milestones,
    summary: {
      total:      milestones.length,
      completed:  milestones.filter((m) => m.status === "COMPLETED").length,
      inProgress: milestones.filter((m) => m.status === "IN_PROGRESS").length,
      pending:    milestones.filter((m) => m.status === "PENDING").length,
    },
  });
}));

/**
 * GET /api/intern-tracker/intern/compliance
 * { submitted, workingDays, compliance: number (0–100) }
 * Counts Mon–Fri days since intern.startDate and divides submitted standups.
 */
router.get("/intern/compliance", requireRole("Intern"), wrap(async (req, res) => {
  const intern = await Intern.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!intern) return res.status(404).json({ error: "Intern profile not found" });

  const start = new Date(intern.startDate || intern.createdAt);
  start.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let workingDays = 0;
  const cursor = new Date(start);
  while (cursor <= today) {
    const dow = cursor.getDay();
    if (dow !== 0 && dow !== 6) workingDays++;
    cursor.setDate(cursor.getDate() + 1);
  }

  const submitted = await Standup.countDocuments({
    internId: intern._id,
    date: { $gte: start, $lte: today },
  });

  const compliance = workingDays > 0 ? Math.round((submitted / workingDays) * 100) : 0;
  return res.json({ submitted, workingDays, compliance });
}));

/**
 * GET /api/intern-tracker/intern/feedback
 * Published reviews visible to the intern themselves.
 */
router.get("/intern/feedback", requireRole("Intern"), wrap(async (req, res) => {
  const intern = await Intern.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!intern) return res.status(404).json({ error: "Intern profile not found" });

  const reviews = await Review.find({ internId: intern._id, state: "PUBLISHED" })
    .populate("authorBuddyId", "name email")
    .sort({ publishedAt: -1 })
    .lean();

  return res.json({ reviews });
}));

// ════════════════════════════════════════════════════════════════════════════
//  TECH LEAD ROUTES   (role = "Tech Lead")
// ════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/intern-tracker/tech-lead/interns
 * All interns whose Assignment.techLeadId = this TL. Includes buddy info.
 */
router.get("/tech-lead/interns", requireRole("Tech Lead"), wrap(async (req, res) => {
  const tlUser = await User.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!tlUser) return res.status(404).json({ error: "User not found" });

  const assignments = await Assignment.find({ techLeadId: tlUser._id })
    .populate("internId", "name email employeeCode department startDate endDate status")
    .populate("buddyId",  "name email")
    .lean();

  const interns = assignments
    .filter((a) => a.internId)
    .map((a) => ({
      ...(a.internId),
      buddyAssigned:   !!a.buddyId,
      buddy:           a.buddyId || null,
      assignmentId:    a._id,
      assignmentState: a.state,
    }));

  return res.json({ interns });
}));

/**
 * GET /api/intern-tracker/tech-lead/standup-feed
 * Standups from all interns under this TL.
 * Query: ?date=YYYY-MM-DD  &page=1  &limit=30
 */
router.get("/tech-lead/standup-feed", requireRole("Tech Lead"), wrap(async (req, res) => {
  const tlUser = await User.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!tlUser) return res.status(404).json({ error: "User not found" });

  const assignments = await Assignment.find({ techLeadId: tlUser._id }, "internId").lean();
  const internIds   = assignments.map((a) => a.internId);

  const page  = Math.max(1, parseInt(req.query.page)  || 1);
  const limit = Math.min(50, parseInt(req.query.limit) || 30);

  const filter = { internId: { $in: internIds } };
  if (req.query.date) {
    const d = new Date(req.query.date);
    d.setHours(0, 0, 0, 0);
    const dEnd = new Date(d);
    dEnd.setHours(23, 59, 59, 999);
    filter.date = { $gte: d, $lte: dEnd };
  }

  const [standups, total] = await Promise.all([
    Standup.find(filter)
      .populate("internId", "name employeeCode department")
      .populate("buddyId",  "name")
      .sort({ date: -1, submittedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Standup.countDocuments(filter),
  ]);

  return res.json({ standups, total, page, limit });
}));

/**
 * GET /api/intern-tracker/tech-lead/reviews
 * Reviews in state "TL_REVIEW" for interns under this TL.
 */
router.get("/tech-lead/reviews", requireRole("Tech Lead"), wrap(async (req, res) => {
  const tlUser = await User.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!tlUser) return res.status(404).json({ error: "User not found" });

  const assignments = await Assignment.find({ techLeadId: tlUser._id }, "internId").lean();
  const internIds   = assignments.map((a) => a.internId);

  const reviews = await Review.find({ internId: { $in: internIds }, state: "TL_REVIEW" })
    .populate("internId",      "name email employeeCode")
    .populate("authorBuddyId", "name")
    .sort({ updatedAt: -1 })
    .lean();

  return res.json({ reviews });
}));

/**
 * POST /api/intern-tracker/tech-lead/reviews/:reviewId/forward
 * TL adds comment and advances review from TL_REVIEW → MGR_REVIEW.
 * Body: { comment?: string }
 */
router.post("/tech-lead/reviews/:reviewId/forward", requireRole("Tech Lead"), wrap(async (req, res) => {
  const { comment } = req.body;

  const tlUser = await User.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!tlUser) return res.status(404).json({ error: "User not found" });

  const review = await Review.findById(req.params.reviewId);
  if (!review) return res.status(404).json({ error: "Review not found" });
  if (review.state !== "TL_REVIEW") {
    return res.status(409).json({ error: `Review is in "${review.state}" — cannot forward from here` });
  }

  // Verify TL owns this intern
  const owns = await Assignment.findOne({ internId: review.internId, techLeadId: tlUser._id }).lean();
  if (!owns) return res.status(403).json({ error: "This review does not belong to your interns" });

  // Close TL stage
  const tlIdx = review.stages.findIndex((s) => s.stage === "TL_REVIEW");
  if (tlIdx >= 0) {
    review.stages[tlIdx].comment  = comment?.trim() || "";
    review.stages[tlIdx].exitedAt = new Date();
  } else {
    review.stages.push({ stage: "TL_REVIEW", actorId: tlUser._id,
      comment: comment?.trim() || "", enteredAt: new Date(), exitedAt: new Date() });
  }

  // Open MGR stage
  review.stages.push({ stage: "MGR_REVIEW", actorId: null, enteredAt: new Date(), exitedAt: null });
  review.state = "MGR_REVIEW";
  await review.save();

  return res.json({ review });
}));

/**
 * POST /api/intern-tracker/tech-lead/assign-buddy
 * Body: { internId: string, buddyUserId: string }
 * Validates: intern belongs to this TL, buddyUserId has role "Buddy".
 */
router.post("/tech-lead/assign-buddy", requireRole("Tech Lead"), wrap(async (req, res) => {
  const { internId, buddyUserId } = req.body;
  if (!internId)    return res.status(400).json({ error: "internId is required" });
  if (!buddyUserId) return res.status(400).json({ error: "buddyUserId is required" });

  const tlUser = await User.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!tlUser) return res.status(404).json({ error: "User not found" });

  const assignment = await Assignment.findOne({ internId, techLeadId: tlUser._id });
  if (!assignment) return res.status(403).json({ error: "This intern is not in your team" });

  const buddyUser = await User.findById(buddyUserId).lean();
  if (!buddyUser)            return res.status(404).json({ error: "Buddy user not found" });
  if (buddyUser.role !== "Buddy") {
    return res.status(400).json({ error: `"${buddyUser.name}" has role "${buddyUser.role}", not "Buddy"` });
  }

  assignment.history = assignment.history || [];
  assignment.history.push({
    field: "buddyId", fromId: assignment.buddyId || null,
    toId: buddyUserId, byUserId: tlUser._id, at: new Date(),
  });
  assignment.buddyId = buddyUserId;
  if (assignment.state === "TECHLEAD_ASSIGNED") assignment.state = "BUDDY_ASSIGNED";
  await assignment.save();

  const populated = await Assignment.findById(assignment._id).populate("buddyId", "name email").lean();
  return res.json({ assignment: populated });
}));

/**
 * GET /api/intern-tracker/tech-lead/buddies
 * List of all active Buddy users for the assignment dropdown.
 */
router.get("/tech-lead/buddies", requireRole("Tech Lead"), wrap(async (req, res) => {
  const buddies = await User.find(
    { role: "Buddy", isActive: { $ne: false } },
    "name email employeeId"
  ).sort({ name: 1 }).lean();

  return res.json({ buddies });
}));

/**
 * GET /api/intern-tracker/tech-lead/dashboard-summary
 * { totalInterns, todayStandups, pendingReviews, unassignedBuddy, buddyAssignmentComplete }
 */
router.get("/tech-lead/dashboard-summary", requireRole("Tech Lead"), wrap(async (req, res) => {
  const tlUser = await User.findOne({ employeeId: SSO_ID(req.user) }).lean();
  if (!tlUser) return res.status(404).json({ error: "User not found" });

  const assignments = await Assignment.find({ techLeadId: tlUser._id }, "internId buddyId").lean();
  const internIds   = assignments.map((a) => a.internId);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [todayStandups, pendingReviews, unassignedBuddy] = await Promise.all([
    Standup.countDocuments({ internId: { $in: internIds }, date: today }),
    Review.countDocuments({ internId: { $in: internIds }, state: "TL_REVIEW" }),
    Assignment.countDocuments({ internId: { $in: internIds }, buddyId: null }),
  ]);

  return res.json({
    totalInterns: internIds.length,
    todayStandups,
    pendingReviews,
    unassignedBuddy,
    buddyAssignmentComplete: internIds.length - unassignedBuddy,
  });
}));

// ─── Error handler for this router ───────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, _next) => {
  console.error("[techLeadIntern.routes]", err.message);
  return res.status(500).json({ error: err.message || "Internal server error" });
});

module.exports = router;
