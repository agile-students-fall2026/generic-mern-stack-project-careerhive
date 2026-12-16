export default function AuthorizationNote({ profile }) {
  if (!profile?.skills?.length || profile.workAuthorization?.trim()) return null
  return (
    <p>
      Your work authorization isn’t filled in, so match scores might be off.
      {' '}<a href="#/profile/edit">Add it to your profile</a>
    </p>
  )
}
