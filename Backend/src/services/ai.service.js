const { GoogleGenAI } = require("@google/genai")
const { z } = require("zod/v4")
const puppeteer = require("puppeteer")
const { RequestError } = require("../middlewares/error.middleware")

const requiredText = z.string().trim().min(1)
const questionSchema = z.object({
    question: requiredText,
    intention: requiredText.describe("Why the interviewer asks this question"),
    answer: requiredText.describe("How to answer the question and which points to cover")
})
const interviewReportSchema = z.object({
    matchScore: z.number().min(0).max(100).describe("How well the candidate matches the job"),
    technicalQuestions: z.array(questionSchema).describe("Technical interview questions"),
    behavioralQuestions: z.array(questionSchema).describe("Behavioral interview questions"),
    skillGaps: z.array(z.object({
        skill: requiredText,
        severity: z.enum(["low", "medium", "high"])
    })).describe("Skills the candidate lacks and how important they are"),
    preparationPlan: z.array(z.object({
        day: z.number().int().min(1),
        focus: requiredText,
        tasks: z.array(requiredText)
    })).describe("A day-by-day preparation plan starting at day 1"),
    title: requiredText.describe("The title of the job")
})
const resumePdfSchema = z.object({
    html: requiredText.describe("The resume as HTML")
})

async function generateStructuredContent(apiKey, prompt, schema) {
    if (!apiKey) {
        throw new RequestError(503, "AI_NOT_CONFIGURED", "AI generation is currently unavailable. Ask the app administrator to check the Gemini configuration.")
    }

    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 90000 } })
    const { $schema, ...responseJsonSchema } = z.toJSONSchema(schema, { target: "draft-7", io: "input" })
    let response
    try {
        response = await ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseJsonSchema
            }
        })
    } catch (error) {
        if (error.status === 429) {
            throw new RequestError(503, "AI_RATE_LIMITED", "Gemini has reached its usage limit. Please try again later.")
        }
        if ([400, 401, 403, 404].includes(error.status)) {
            throw new RequestError(502, "AI_REQUEST_REJECTED", "Gemini rejected the request. Ask the app administrator to check the API key and model access.")
        }
        if (["TimeoutError", "AbortError"].includes(error.name) || [408, 504].includes(error.status)) {
            throw new RequestError(504, "AI_TIMEOUT", "Gemini took too long to respond. Please try again.")
        }
        throw new RequestError(502, "AI_UNAVAILABLE", "Couldn’t reach Gemini. Please try again.")
    }

    try {
        return schema.parse(JSON.parse(response?.text))
    } catch {
        throw new RequestError(502, "INVALID_AI_RESPONSE", "Gemini returned an incomplete or invalid result. Please try again.")
    }
}

async function generateInterviewReport(apiKey, { resume, selfDescription, jobDescription }) {
    const prompt = `Generate an interview report for a candidate with the following details:
Resume: ${resume}
Self Description: ${selfDescription}
Job Description: ${jobDescription}`

    return generateStructuredContent(apiKey, prompt, interviewReportSchema)
}

async function generatePdfFromHtml(htmlContent) {
    const browser = await puppeteer.launch({ handleSIGINT: false, handleSIGTERM: false })
    try {
        const page = await browser.newPage()
        await page.setContent(htmlContent, { waitUntil: "networkidle0" })
        return await page.pdf({
            format: "A4",
            margin: { top: "20mm", bottom: "20mm", left: "15mm", right: "15mm" }
        })
    } finally {
        await browser.close()
    }
}

async function generateResumePdf(apiKey, { resume, selfDescription, jobDescription }) {
    const prompt = `Generate a one- or two-page resume for a candidate with the following details:
Resume: ${resume}
Self Description: ${selfDescription}
Job Description: ${jobDescription}

Return a JSON object with a single "html" field containing the resume. Tailor it to the job description and highlight the candidate's relevant experience and strengths. Use natural language, a simple professional design, and formatting that keeps the text easy to read and parse by an applicant tracking system.`

    const { html } = await generateStructuredContent(apiKey, prompt, resumePdfSchema)
    return generatePdfFromHtml(html)
}

module.exports = { generateInterviewReport, generateResumePdf }
