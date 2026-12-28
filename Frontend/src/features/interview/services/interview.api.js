import { api } from "../../../api.js"

function readReport(data) {
    const report = data?.interviewReport
    if (typeof report?._id !== "string" || !report._id
        || !Array.isArray(report.technicalQuestions) || !Array.isArray(report.behavioralQuestions)
        || !Array.isArray(report.preparationPlan) || !Array.isArray(report.skillGaps)) {
        throw new Error("The server returned an incomplete interview report. Please try again.")
    }
    return report
}

export async function generateInterviewReport({ jobDescription, selfDescription, resumeFile }) {
    const formData = new FormData()
    formData.append("jobDescription", jobDescription)
    formData.append("selfDescription", selfDescription)
    if (resumeFile) formData.append("resume", resumeFile)

    const response = await api.post("/api/interview/", formData)
    return readReport(response.data)
}

export async function getInterviewReportById(interviewId, signal) {
    const response = await api.get(`/api/interview/report/${encodeURIComponent(interviewId)}`, { signal })
    return readReport(response.data)
}

export async function getAllInterviewReports(signal) {
    const response = await api.get("/api/interview/", { signal })
    const reports = response.data?.interviewReports
    if (!Array.isArray(reports)) throw new Error("The server didn’t return your recent reports.")
    return reports
}

export async function generateResumePdf({ interviewReportId }) {
    const response = await api.post(`/api/interview/resume/pdf/${interviewReportId}`, null, { responseType: "blob" })
    if (!(response.data instanceof Blob) || !response.data.size || response.data.type !== "application/pdf") {
        throw new Error("The server didn’t return a resume PDF. Please try again.")
    }
    return response.data
}
