import { extractText, getDocumentProxy } from 'unpdf'

export function resumeFilename(name) {
    const base = String(name || '').split(/[/\\]/).pop()
    if (!base || base.length > 180 || !base.toLowerCase().endsWith('.pdf')) return null
    return base
}

export async function extractResumeText(buffer) {
    if (buffer.includes(Buffer.from('/Encrypt'))) {
        const error = new Error('This PDF is password-protected. Remove the password and try again.')
        error.status = 400
        throw error
    }
    try {
        const pdf = await getDocumentProxy(new Uint8Array(buffer))
        const extracted = await extractText(pdf, { mergePages: true })
        const text = (Array.isArray(extracted.text) ? extracted.text.join('\n') : extracted.text || '').trim()
        if (!text) {
            const error = new Error('This PDF has no selectable text. Upload a text-based PDF, not a scan.')
            error.status = 400
            throw error
        }
        return text
    } catch (error) {
        if (error.status === 400) throw error
        const name = String(error?.name || error?.message || '')
        if (/password/i.test(name)) {
            const next = new Error('This PDF is password-protected. Remove the password and try again.')
            next.status = 400
            throw next
        }
        const next = new Error('This PDF could not be read. Upload a text-based PDF that is not damaged.')
        next.status = 400
        throw next
    }
}
