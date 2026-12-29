const { PDFParse } = require("pdf-parse")
const { isObjectIdOrHexString } = require("mongoose")
const { generateInterviewReport, generateResumePdf } = require("../services/ai.service")
const interviewReportModel = require("../models/interviewReport.model")
const { RequestError } = require("../middlewares/error.middleware")

async function readResume(file) {
    if (!/\.pdf$/i.test(file.originalname)) {
        throw new RequestError(415, "INVALID_RESUME_TYPE", "Upload your resume as a PDF.")
    }

    const parser = new PDFParse({ data: file.buffer })
    let text
    try {
        const result = await parser.getText()
        text = result.pages.map(page => page.text.trim()).filter(Boolean).join("\n\n")
    } catch {
        throw new RequestError(422, "UNREADABLE_RESUME", "We couldn’t open that PDF. Try an unlocked PDF or enter a self-description.")
    } finally {
        await parser.destroy()
    }
    if (!text) {
        throw new RequestError(422, "EMPTY_RESUME", "This PDF has no selectable text. Upload a text-based PDF or enter a self-description.")
    }
    return text
}


/**
 * @description Controller to generate interview report based on user self description, resume and job description.
 */
async function generateInterViewReportController(req, res) {

    const jobDescription = typeof req.body?.jobDescription === "string" ? req.body.jobDescription.trim() : ""
    const selfDescription = typeof req.body?.selfDescription === "string" ? req.body.selfDescription.trim() : ""
    if (!jobDescription) {
        throw new RequestError(400, "MISSING_JOB_DESCRIPTION", "Enter a job description to generate an interview report.")
    }
    if (!req.file && !selfDescription) {
        throw new RequestError(400, "MISSING_PROFILE", "Upload a PDF resume or enter a self-description.")
    }

    const resume = req.file ? await readResume(req.file) : ""
    const interViewReportByAi = await generateInterviewReport(req.app.locals.config.aiApiKey, {
        resume,
        selfDescription,
        jobDescription
    })

    let interviewReport
    try {
        interviewReport = await interviewReportModel.create({
            ...interViewReportByAi,
            user: req.user.id,
            resume,
            selfDescription,
            jobDescription
        })
    } catch {
        throw new RequestError(503, "REPORT_SAVE_FAILED", "Your interview report couldn’t be saved. Please try again.")
    }

    res.status(201).json({
        message: "Interview report generated successfully.",
        interviewReport
    })

}

/**
 * @description Controller to get interview report by interviewId.
 */
async function getInterviewReportByIdController(req, res) {

    const { interviewId } = req.params

    const interviewReport = isObjectIdOrHexString(interviewId)
        ? await interviewReportModel.findOne({ _id: interviewId, user: req.user.id })
        : null

    if (!interviewReport) {
        return res.status(404).json({
            message: "Interview report not found."
        })
    }

    res.status(200).json({
        message: "Interview report fetched successfully.",
        interviewReport
    })
}


/**
 * @description Controller to get all interview reports of logged in user.
 */
async function getAllInterviewReportsController(req, res) {
    const interviewReports = await interviewReportModel.find({ user: req.user.id }).sort({ createdAt: -1 }).select("-resume -selfDescription -jobDescription -__v -technicalQuestions -behavioralQuestions -skillGaps -preparationPlan")

    res.status(200).json({
        message: "Interview reports fetched successfully.",
        interviewReports
    })
}


/**
 * @description Controller to generate resume PDF based on user self description, resume and job description.
 */
async function generateResumePdfController(req, res) {
    const { interviewReportId } = req.params

    const interviewReport = isObjectIdOrHexString(interviewReportId)
        ? await interviewReportModel.findOne({ _id: interviewReportId, user: req.user.id })
        : null

    if (!interviewReport) {
        return res.status(404).json({
            message: "Interview report not found."
        })
    }

    const { resume, jobDescription, selfDescription } = interviewReport

    const pdfBuffer = await generateResumePdf(req.app.locals.config.aiApiKey, { resume, jobDescription, selfDescription })

    res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename=resume_${interviewReportId}.pdf`
    })

    res.send(Buffer.from(pdfBuffer))
}

module.exports = { generateInterViewReportController, getInterviewReportByIdController, getAllInterviewReportsController, generateResumePdfController }
