import multer from 'multer'

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
})

export function receiveResume(req, res, next) {
    upload.single('resume')(req, res, (error) => {
        if (!error) return next()
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'Resume PDF must be 5 MB or smaller.' })
        }
        return res.status(400).json({ error: 'Upload one PDF resume.' })
    })
}
