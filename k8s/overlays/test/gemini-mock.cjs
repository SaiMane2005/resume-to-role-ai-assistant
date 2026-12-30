const { createRequire } = require("node:module")
const appRequire = createRequire("/app/package.json")
const gemini = appRequire.resolve("@google/genai")

// Replace the SDK before the API can import its network client.
require.cache[gemini] = {
    id: gemini,
    filename: gemini,
    loaded: true,
    exports: {
        GoogleGenAI: class {
            models = {
                async generateContent({ config }) {
                    if (!config.responseJsonSchema.properties.matchScore) {
                        throw new Error("Only interview report generation is permitted by this fixture.")
                    }
                    return { text: JSON.stringify({
                        title: "Synthetic Kubernetes interview",
                        matchScore: 82,
                        technicalQuestions: [],
                        behavioralQuestions: [],
                        skillGaps: [],
                        preparationPlan: [],
                    }) }
                },
            }
        },
    },
}
