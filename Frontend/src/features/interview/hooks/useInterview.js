import { useEffect, useState } from "react"
import { getAllInterviewReports, getInterviewReportById, generateResumePdf } from "../services/interview.api"

export function useInterview(interviewId) {
    const [result, setResult] = useState(null)

    useEffect(() => {
        const controller = new AbortController()
        const request = interviewId
            ? getInterviewReportById(interviewId, controller.signal)
            : getAllInterviewReports(controller.signal)

        request.then(data => {
            if (!controller.signal.aborted) setResult({ interviewId, data })
        }).catch(error => {
            if (!controller.signal.aborted) setResult({ interviewId, error })
        })
        return () => controller.abort()
    }, [interviewId])

    const current = result?.interviewId === interviewId ? result : null
    return {
        loading: !current,
        error: current?.error,
        report: interviewId ? current?.data : null,
        reports: interviewId ? [] : current?.data ?? []
    }
}

export async function downloadResume(interviewReportId) {
    const pdf = await generateResumePdf({ interviewReportId })
    const url = window.URL.createObjectURL(pdf)
    const link = document.createElement("a")
    link.href = url
    link.download = `resume_${interviewReportId}.pdf`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000)
}
