import { useEffect, useState } from 'react'
import { getResume, uploadResume } from '../data/api.js'
import { useAppState } from '../data/useAppState.js'
import './MyProfile.css'

function MyProfile() {
    const appState = useAppState()
    const profile = appState.profile
    const [resume, setResume] = useState(null)
    const [file, setFile] = useState(null)
    const [uploading, setUploading] = useState(false)
    const [notice, setNotice] = useState('')
    const [uploadError, setUploadError] = useState('')

    useEffect(() => {
        let active = true
        getResume().then(
            (saved) => { if (active) setResume(saved) },
            (error) => { if (active) setUploadError(error.message) }
        )
        return () => { active = false }
    }, [])

    async function onUpload(event) {
        event.preventDefault()
        if (!file || uploading) return
        setUploading(true)
        setNotice('')
        setUploadError('')
        try {
            const saved = await uploadResume(file)
            setResume(saved)
            setNotice('Resume uploaded.')
            setFile(null)
            event.target.reset()
        } catch (error) {
            setUploadError(error.message)
        } finally {
            setUploading(false)
        }
    }

    if (appState.status === 'error') return <p role="alert">{appState.message}</p>
    if (appState.status === 'loading' || !profile) return <p>Loading profile…</p>

    return (
        <section className="profile">
            <h1>My Profile</h1>
            <div className="profile-header">
                {profile.photo === '' ? <div className="profile-photo">user photo</div> : <img className="profile-photo" src={profile.photo} alt="" width="72" height="72" />}
                <div>
                    <p className="profile-name">{profile.name === '' ? 'Name not added yet' : profile.name}</p>
                    <p className="profile-email">{profile.email === '' ? 'Email not added yet' : profile.email}</p>
                </div>
            </div>
    
            <section className="profile-card">
                <h2>Education</h2>
                {profile.major === '' ? (
                    <p>Not added yet</p>
                ) : (
                    <p>{profile.degree} {profile.major}, {profile.school}. Expected graduation: {profile.graduationDate}</p>
                )}
            </section>
    
            <section className="profile-card">
                <h2>Skills</h2>
                {profile.skills.length === 0 ? <p>Not added yet</p> : (
                    <ul className="profile-tags">
                        {profile.skills.map((skill) => <li key={skill}>{skill}</li>)}
                    </ul>
                )}
            </section>
    
            <section className="profile-card">
                <h2>Looking for</h2>
                {profile.lookingFor.length === 0 ? <p>Not added yet</p> : (
                    <ul className="profile-tags">
                        {profile.lookingFor.map((role) => <li key={role}>{role}</li>)}
                    </ul>
                )}
            </section>
    
            <section className="profile-card">
                <h2>Preferred locations</h2>
                {profile.locations.length === 0 ? <p>Not added yet</p> : (
                    <ul className="profile-tags">
                        {profile.locations.map((location) => <li key={location}>{location}</li>)}
                    </ul>
                )}
            </section>
    
            <section className="profile-card">
                <h2>Work authorization</h2>
                <p>{profile.workAuthorization === '' ? 'Not added yet' : profile.workAuthorization}</p>
            </section>

            <section className="profile-card" aria-labelledby="resume-heading">
                <h2 id="resume-heading">Resume</h2>
                <p id="resume-help">Upload one text-based PDF, up to 5 MB. Your saved profile stays the same.</p>
                <p>{resume ? 'Active resume: ' + resume.filename : 'No resume uploaded yet.'}</p>
                <form className="profile-resume" onSubmit={onUpload}>
                    <label htmlFor="resume-file">PDF resume</label>
                    <input
                        id="resume-file"
                        name="resume"
                        type="file"
                        accept="application/pdf,.pdf"
                        aria-describedby="resume-help"
                        disabled={uploading}
                        onChange={(event) => {
                            setFile(event.target.files?.[0] || null)
                            setNotice('')
                            setUploadError('')
                        }}
                    />
                    <button className="ui-button" type="submit" disabled={!file || uploading}>Upload resume</button>
                </form>
                {uploading ? <p role="status">Uploading resume…</p> : null}
                {notice ? <p role="status">{notice}</p> : null}
                {uploadError ? <p role="alert">{uploadError}</p> : null}
            </section>
    
            <a className="ui-button profile-edit" href="#/profile/edit">Edit Profile</a>
        </section>
    )
}

export default MyProfile;