import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'

const emptyStudent = {
  full_name: '',
  email: '',
  gender: '',
  course: '',
}

const genderOptions = { female: 'Female', male: 'Male' }

// Also names a value that older records may still have.
const genderLabels = { ...genderOptions, prefer_not_to_say: 'Prefer not to say' }

const courseOptions = { BSBA: 'BSBA', BSIT: 'BSIT', BSED: 'BSED', BEED: 'BEED' }

// Shown in this order. The Student ID is filled in by the server.
const fields = [
  { name: 'full_name', label: 'Full Name', maxLength: 150 },
  { name: 'student_number', label: 'Student ID', generated: true },
  { name: 'email', label: 'Email Address', type: 'email', maxLength: 150 },
  { name: 'gender', label: 'Gender', options: genderOptions },
  { name: 'course', label: 'Course', options: courseOptions },
]

// Same rules as students.php. The server checks them again.
function validate(form) {
  const errors = {}

  if (form.full_name.trim().length < 2) {
    errors.full_name = 'Full name is required.'
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    errors.email = 'Enter a valid email address.'
  }

  if (!form.gender) {
    errors.gender = 'Select a gender.'
  }

  if (!form.course) {
    errors.course = 'Select a course.'
  }

  return errors
}

export default function StudentRecords() {
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [message, setMessage] = useState('')
  const [newId, setNewId] = useState(null)
  const [viewing, setViewing] = useState(null)

  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(emptyStudent)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  // Blocks a second submit before the screen has updated.
  const submitting = useRef(false)

  async function loadStudents() {
    setLoading(true)
    setLoadError('')

    try {
      const result = await api.get('students.php')
      setStudents(result.data || [])
    } catch (err) {
      setLoadError(err.message || 'Unable to load student records.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadStudents()
  }, [])

  const filtered = students.filter((student) =>
    [
      student.student_number,
      student.full_name,
      student.email,
      student.course,
    ]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase())
  )

  function openForm() {
    setForm(emptyStudent)
    setErrors({})
    setFormError('')
    setMessage('')
    setShowForm(true)
  }

  function closeForm() {
    if (submitting.current) return
    setShowForm(false)
    setForm(emptyStudent)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (submitting.current) return

    const problems = validate(form)
    setErrors(problems)
    setFormError('')

    if (Object.keys(problems).length > 0) {
      setFormError('Please correct the fields marked below.')
      return
    }

    submitting.current = true
    setSaving(true)

    try {
      const result = await api.post('students.php', form)

      setShowForm(false)
      setForm(emptyStudent)
      setMessage(
        `Student account for ${form.full_name.trim()} created. ` +
          `Student ID: ${result.student_number}. Default password: student@123`
      )
      setNewId(result.student_id)
      setSearch('')
      await loadStudents()
    } catch (err) {
      setFormError(err.message || 'Unable to create the student account.')
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <header className="dashboard-header">
        <div>
          <h1>Student Records</h1>
          <p>Register and view student accounts.</p>
        </div>

        <button className="add-student-button" onClick={openForm}>
          + Add Student
        </button>
      </header>

      {message && (
        <p className="success-message" role="status">
          {message}
        </p>
      )}

      {loadError && <p className="error">{loadError}</p>}

      <section className="dashboard-panel">
        <div className="assessment-toolbar">
          <input
            type="search"
            placeholder="Search ID, name, email, or course..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <button className="secondary-button" onClick={() => setSearch('')}>
            Clear
          </button>
        </div>

        {loading ? (
          <p className="loading-message">Loading student records...</p>
        ) : filtered.length === 0 ? (
          <p className="empty-message">No students found.</p>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Student ID</th>
                  <th>Full Name</th>
                  <th>Email</th>
                  <th>Gender</th>
                  <th>Course</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filtered.map((student) => (
                  <tr
                    key={student.id}
                    className={Number(student.id) === newId ? 'new-row' : ''}
                  >
                    <td>{student.student_number || '—'}</td>
                    <td>{student.full_name}</td>
                    <td>{student.email || '—'}</td>
                    <td>{genderLabels[student.gender] || '—'}</td>
                    <td>{student.course || '—'}</td>
                    <td>
                      <button
                        className="secondary-button"
                        onClick={() => setViewing(student)}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {viewing && (
        <div className="modal-overlay">
          <section className="assessment-modal student-modal">
            <div className="panel-heading">
              <h2>Student Details</h2>

              <button
                className="close-button"
                type="button"
                aria-label="Close"
                onClick={() => setViewing(null)}
              >
                ×
              </button>
            </div>

            <p><strong>Student ID:</strong> {viewing.student_number || '—'}</p>
            <p><strong>Full Name:</strong> {viewing.full_name}</p>
            <p><strong>Email Address:</strong> {viewing.email || '—'}</p>
            <p><strong>Gender:</strong> {genderLabels[viewing.gender] || '—'}</p>
            <p><strong>Course:</strong> {viewing.course || '—'}</p>
            <p><strong>Account Status:</strong> Active</p>
          </section>
        </div>
      )}

      {showForm && (
        <div className="modal-overlay">
          <section className="assessment-modal student-modal">
            <div className="panel-heading">
              <div>
                <h2>Add Student</h2>
                <p>Default password: student@123</p>
              </div>

              <button
                className="close-button"
                type="button"
                aria-label="Close"
                onClick={closeForm}
                disabled={saving}
              >
                ×
              </button>
            </div>

            <form className="assessment-form" onSubmit={handleSubmit} noValidate>
              {formError && (
                <div className="modal-error" role="alert">
                  {formError}
                </div>
              )}

              <div className="student-fields">
                {fields.map((field) => {
                  if (field.generated) {
                    return (
                      <div key={field.name}>
                        <label htmlFor="student-student_number">{field.label}</label>
                        <input
                          id="student-student_number"
                          className="readonly-input"
                          value=""
                          placeholder="Generated automatically"
                          readOnly
                        />
                      </div>
                    )
                  }

                  const shared = {
                    id: `student-${field.name}`,
                    value: form[field.name],
                    onChange: (e) => {
                      setForm({ ...form, [field.name]: e.target.value })
                      setErrors({ ...errors, [field.name]: '' })
                    },
                    'aria-invalid': !!errors[field.name],
                    disabled: saving,
                  }

                  return (
                  <div key={field.name}>
                    <label htmlFor={`student-${field.name}`}>{field.label}</label>

                    {field.options ? (
                      <select {...shared}>
                        <option value="">Select {field.label.toLowerCase()}</option>
                        {Object.entries(field.options).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        {...shared}
                        type={field.type || 'text'}
                        placeholder={field.placeholder}
                        maxLength={field.maxLength}
                        autoComplete={field.autoComplete}
                      />
                    )}

                    {errors[field.name] && (
                      <p className="field-error">{errors[field.name]}</p>
                    )}
                  </div>
                  )
                })}
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={closeForm}
                  disabled={saving}
                >
                  Close
                </button>

                <button type="submit" className="add-student-button" disabled={saving}>
                  {saving ? 'Saving...' : 'Create Account'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
