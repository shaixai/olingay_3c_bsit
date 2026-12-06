
import { useEffect, useMemo, useState } from 'react'
import { api } from './api.js'

const pages = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'assessment', label: 'My Assessment', icon: 'assessment' },
  { id: 'schedule', label: 'Installment Schedule', icon: 'schedule' },
  { id: 'payments', label: 'Payment History', icon: 'payments' },
  { id: 'permit', label: 'Exam Permit', icon: 'permit' },
  { id: 'profile', label: 'My Profile', icon: 'profile' },
]

// The student menu, grouped like the cashier menu.
const menuGroups = [
  { title: 'Overview', ids: ['dashboard'] },
  { title: 'Billing', ids: ['assessment', 'schedule', 'payments'] },
  { title: 'Exams', ids: ['permit'] },
  { title: 'Account', ids: ['profile'] },
]

// Sidebar icons: simple line drawings on a 24 x 24 grid.
const icons = {
  dashboard: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  assessment: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7',
  schedule: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
  payments: 'M3 6h18v13H3zM3 10h18M7 15h4',
  permit: 'M3 8h18v10H3zM3 12h18M7 16h3M8 8V5h8v3',
  profile: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  logout: 'M10 4H4v16h6M16 8l4 4-4 4M20 12H9',
  menu: 'M4 7h16M4 12h16M4 17h16',
}

function Icon({ name }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="19"
      height="19"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  )
}

const periods = ['prelim', 'midterm', 'final']

function money(value) {
  return Number(value || 0).toLocaleString('en-PH', {
    style: 'currency',
    currency: 'PHP',
  })
}

function date(value) {
  if (!value) return 'Not set'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString('en-PH', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

function statusClass(status) {
  return String(status || 'unpaid').toLowerCase().replaceAll(' ', '-')
}

export default function Students({ user, onLogout, isStaging }) {
  const [page, setPage] = useState('dashboard')
  // Small screens only: the menu is hidden behind a button.
  const [menuOpen, setMenuOpen] = useState(false)
  const [assessments, setAssessments] = useState([])
  const [schedules, setSchedules] = useState([])
  const [payments, setPayments] = useState([])
  const [selectedAssessmentId, setSelectedAssessmentId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    async function loadStudentData() {
      setLoading(true)
      setError('')

      try {
        const [assessmentResult, scheduleResult, paymentResult] =
          await Promise.all([
            api.get('assessments.php?page=1&limit=100'),
            api.get('installment_schedules.php'),
            api.get('payments.php'),
          ])

        if (!active) return

        const assessmentRows = assessmentResult.data || []
        setAssessments(assessmentRows)
        setSchedules(scheduleResult.data || [])
        setPayments(paymentResult.data || [])

        const currentAssessment = assessmentRows.find(
          item => String(item.status || '').toLowerCase() === 'active'
        ) || assessmentRows[0]

        setSelectedAssessmentId(
          currentAssessment ? String(currentAssessment.id) : ''
        )
      } catch (err) {
        if (active) setError(err.message || 'Unable to load student information.')
      } finally {
        if (active) setLoading(false)
      }
    }

    loadStudentData()

    return () => {
      active = false
    }
  }, [])

  const selectedAssessment = assessments.find(
    item => String(item.id) === String(selectedAssessmentId)
  )

  // Always listed as Prelim, Midterm, Final.
  const assessmentSchedules = useMemo(() => {
    if (!selectedAssessment) return []

    return schedules
      .filter(
        item => String(item.assessment_id) === String(selectedAssessment.id)
      )
      .sort((a, b) => periods.indexOf(a.exam_period) - periods.indexOf(b.exam_period))
  }, [schedules, selectedAssessment])

  const scheduleIds = useMemo(
    () => assessmentSchedules.map(item => String(item.id)),
    [assessmentSchedules]
  )

  const assessmentPayments = useMemo(() => {
    if (!selectedAssessment) return []

    return payments.filter(payment => {
      if (
        payment.assessment_id !== undefined &&
        payment.assessment_id !== null
      ) {
        return String(payment.assessment_id) === String(selectedAssessment.id)
      }

      return scheduleIds.includes(String(payment.schedule_id))
    })
  }, [payments, selectedAssessment, scheduleIds])

  const postedPayments = assessmentPayments.filter(
    payment => String(payment.status).toLowerCase() === 'posted'
  )

  const totalPaid = postedPayments.reduce(
    (sum, payment) => sum + Number(payment.amount_paid || 0),
    0
  )

  const totalFees = Number(selectedAssessment?.total_fees || 0)
  const balance = Math.max(0, totalFees - totalPaid)
  const progress = totalFees > 0
    ? Math.min(100, (totalPaid / totalFees) * 100)
    : 0

  function getScheduleStatus(schedule) {
    if (schedule.payment_status) return schedule.payment_status

    const paid = postedPayments
      .filter(item => String(item.schedule_id) === String(schedule.id))
      .reduce((sum, item) => sum + Number(item.amount_paid || 0), 0)

    if (paid >= Number(schedule.amount_due || 0)) return 'paid'
    if (paid > 0) return 'partial'

    if (schedule.due_date && new Date(schedule.due_date) < new Date()) {
      return 'overdue'
    }

    return 'unpaid'
  }

  // Exam eligibility for each period, as decided by permits.php.
  const [eligibility, setEligibility] = useState({})
  // The full answer of permits.php for each period (used by the Exam Permit page).
  const [permitResults, setPermitResults] = useState({})

  useEffect(() => {
    let active = true
    setEligibility({})
    setPermitResults({})

    if (!selectedAssessmentId) return

    periods.forEach(async period => {
      let value
      let outcome

      try {
        const result = await api.get(
          `permits.php?assessment_id=${encodeURIComponent(selectedAssessmentId)}&exam_period=${period}`
        )
        value = result.data?.eligible ? 'eligible' : 'not-eligible'
        outcome = { data: result.data || null }
      } catch (err) {
        value = 'unknown'
        outcome = { error: err.message || 'Unable to check permit eligibility.' }
      }

      if (active) {
        setEligibility(current => ({ ...current, [period]: value }))
        setPermitResults(current => ({ ...current, [period]: outcome }))
      }
    })

    return () => {
      active = false
    }
  }, [selectedAssessmentId])

  function examBadge(period) {
    const value = eligibility[period]
    const text = {
      eligible: 'Eligible for exam',
      'not-eligible': 'Not yet eligible',
      unknown: 'Unable to check',
    }[value] || 'Checking...'
    const color = { eligible: 'paid', 'not-eligible': 'overdue' }[value] || ''

    return <span className={`student-status ${color}`}>{text}</span>
  }

  function changePage(nextPage) {
    setPage(nextPage)
    setMenuOpen(false)
  }

  function renderDashboard() {
    return (
      <>
        <div className="student-page-heading">
          <div>
            <h2>Student Dashboard</h2>
            <p>Welcome back, {user?.full_name || 'Student'}!</p>
          </div>
        </div>

        <div className="student-assessment-select">
          <label htmlFor="dashboard-assessment">Academic Assessment</label>
          <select
            id="dashboard-assessment"
            value={selectedAssessmentId}
            onChange={event => setSelectedAssessmentId(event.target.value)}
          >
            {assessments.map(item => (
              <option key={item.id} value={item.id}>
                {item.academic_year} - {item.semester}
              </option>
            ))}
          </select>
        </div>

        {!selectedAssessment ? (
          <div className="student-panel">
            <p>No assessment record is currently available.</p>
          </div>
        ) : (
          <>
            <div className="student-stats-grid">
              <div className="student-stat-card">
                <span>Total Assessment</span>
                <strong>{money(totalFees)}</strong>
              </div>
              <div className="student-stat-card">
                <span>Total Paid</span>
                <strong>{money(totalPaid)}</strong>
              </div>
              <div className="student-stat-card">
                <span>Remaining Balance</span>
                <strong>{money(balance)}</strong>
              </div>
            </div>

            <section className="student-panel">
              <div className="student-panel-heading">
                <h3>Tuition Payment Progress</h3>
                <strong>{progress.toFixed(1)}%</strong>
              </div>
              <div className="student-progress-track">
                <div
                  className="student-progress-fill"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p>
                You have paid {money(totalPaid)} out of {money(totalFees)}.
              </p>
            </section>

            <section className="student-panel">
              <h3>Progress per Exam Period</h3>
              {periods.map(period => {
                const schedule = assessmentSchedules.find(
                  item => item.exam_period === period
                )
                const label = period.charAt(0).toUpperCase() + period.slice(1)

                if (!schedule) {
                  return <p key={period}>{label}: not yet scheduled.</p>
                }

                const due = Number(schedule.amount_due || 0)
                const paid = postedPayments
                  .filter(item => String(item.schedule_id) === String(schedule.id))
                  .reduce((sum, item) => sum + Number(item.amount_paid || 0), 0)
                const percent = due > 0 ? Math.min(100, (paid / due) * 100) : 0

                return (
                  <div key={period}>
                    <div className="student-panel-heading">
                      <strong>{label}</strong>
                      <span className={`student-status ${statusClass(getScheduleStatus(schedule))}`}>
                        {getScheduleStatus(schedule)}
                      </span>
                    </div>
                    <div className="student-progress-track">
                      <div
                        className="student-progress-fill"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <p>
                      {money(paid)} paid out of {money(due)} ({percent.toFixed(1)}%)
                    </p>
                    <p>
                      {label} exam: {examBadge(period)}
                    </p>
                  </div>
                )
              })}
            </section>

            <section className="student-panel">
              <h3>Installment Overview</h3>
              {assessmentSchedules.length === 0 ? (
                <p>No installment schedules found.</p>
              ) : (
                <div className="student-table-wrapper">
                  <table>
                    <thead>
                      <tr>
                        <th>Exam Period</th>
                        <th>Amount Due</th>
                        <th>Due Date</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {assessmentSchedules.map(schedule => (
                        <tr key={schedule.id}>
                          <td>{schedule.exam_period}</td>
                          <td>{money(schedule.amount_due)}</td>
                          <td>{date(schedule.due_date)}</td>
                          <td>
                            <span className={`student-status ${statusClass(getScheduleStatus(schedule))}`}>
                              {getScheduleStatus(schedule)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </>
    )
  }

  function renderAssessment() {
    return (
      <>
        <div className="student-page-heading">
          <div>
            <h2>My Assessment</h2>
            <p>View your academic assessment details.</p>
          </div>
        </div>

        {assessments.length === 0 ? (
          <div className="student-panel">No assessment records found.</div>
        ) : (
          <div className="student-panel">
            <label htmlFor="assessment-select">Select Assessment</label>
            <select
              id="assessment-select"
              value={selectedAssessmentId}
              onChange={event => setSelectedAssessmentId(event.target.value)}
            >
              {assessments.map(item => (
                <option key={item.id} value={item.id}>
                  {item.academic_year} - {item.semester}
                </option>
              ))}
            </select>

            {selectedAssessment && (
              <div className="student-details-grid">
                <div>
                  <span>Academic Year</span>
                  <strong>{selectedAssessment.academic_year || '—'}</strong>
                </div>
                <div>
                  <span>Semester</span>
                  <strong>{selectedAssessment.semester || '—'}</strong>
                </div>
                <div>
                  <span>Total Assessment Fees</span>
                  <strong>{money(selectedAssessment.total_fees)}</strong>
                </div>
                <div>
                  <span>Assessment Status</span>
                  <strong>{selectedAssessment.status || '—'}</strong>
                </div>
                <div className="student-full-width">
                  <span>Description</span>
                  <strong>{selectedAssessment.description || 'No description provided.'}</strong>
                </div>
              </div>
            )}
          </div>
        )}
      </>
    )
  }

  function renderSchedule() {
    return (
      <>
        <div className="student-page-heading">
          <div>
            <h2>Installment Schedule</h2>
            <p>Review your installment amounts and due dates.</p>
          </div>
        </div>

        {assessmentSchedules.length === 0 ? (
          <div className="student-panel">No installment schedules found.</div>
        ) : (
          <div className="student-panel">
            <div className="student-table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Exam Period</th>
                    <th>Amount Due</th>
                    <th>Due Date</th>
                    <th>Payment Status</th>
                  </tr>
                </thead>
                <tbody>
                  {assessmentSchedules.map(schedule => (
                    <tr key={schedule.id}>
                      <td>{schedule.exam_period}</td>
                      <td>{money(schedule.amount_due)}</td>
                      <td>{date(schedule.due_date)}</td>
                      <td>
                        <span className={`student-status ${statusClass(getScheduleStatus(schedule))}`}>
                          {getScheduleStatus(schedule)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </>
    )
  }

  function renderPayments() {
    return (
      <>
        <div className="student-page-heading">
          <div>
            <h2>Payment History</h2>
            <p>View your posted and voided payment transactions.</p>
          </div>
        </div>

        {assessmentPayments.length === 0 ? (
          <div className="student-panel">No payment records found for this assessment.</div>
        ) : (
          <div className="student-panel">
            <div className="student-table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Receipt Number</th>
                    <th>Exam Period</th>
                    <th>Amount Paid</th>
                    <th>Payment Date</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {assessmentPayments.map(payment => (
                    <tr key={payment.id}>
                      <td>{payment.receipt_number || '—'}</td>
                      <td>{payment.exam_period || '—'}</td>
                      <td>{money(payment.amount_paid)}</td>
                      <td>{date(payment.payment_date)}</td>
                      <td>
                        <span className={`student-status ${statusClass(payment.status)}`}>
                          {payment.status || '—'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </>
    )
  }

  function renderPermit() {
    return (
      <>
        <div className="student-page-heading">
          <div>
            <h2>Exam Permit</h2>
            <p>Your eligibility for every examination period of the selected semester.</p>
          </div>
        </div>

        <div className="student-panel">
          <label htmlFor="permit-assessment">Semester</label>
          <select
            id="permit-assessment"
            value={selectedAssessmentId}
            onChange={event => setSelectedAssessmentId(event.target.value)}
          >
            {assessments.map(item => (
              <option key={item.id} value={item.id}>
                {item.academic_year} - {item.semester}
              </option>
            ))}
          </select>

          {!selectedAssessmentId && (
            <p>No assessment is available for permit checking.</p>
          )}
        </div>

        {selectedAssessmentId && periods.map(period => {
          const label = period.charAt(0).toUpperCase() + period.slice(1)
          const result = permitResults[period]
          const permit = result?.data

          return (
            <section className="student-panel" key={period}>
              <div className="student-panel-heading">
                <h3>{label} Exam</h3>

                {!result ? (
                  <span className="student-status">Checking...</span>
                ) : result.error ? (
                  <span className="student-status">Unable to check</span>
                ) : (
                  <span className={`student-status ${permit?.eligible ? 'paid' : 'overdue'}`}>
                    {permit?.eligible ? 'Eligible - Permit available' : 'Not eligible'}
                  </span>
                )}
              </div>

              {result?.error && <p className="student-error">{result.error}</p>}

              {permit?.message && <p>{permit.message}</p>}

              {permit?.schedule_structure_valid === false && (
                <p className="student-error">
                  The installment schedule structure is incomplete or invalid.
                </p>
              )}

              {permit?.required_installments && (
                <div className="student-table-wrapper">
                  <table>
                    <thead>
                      <tr>
                        <th>Required Installment</th>
                        <th>Amount Due</th>
                        <th>Amount Paid</th>
                        <th>Remaining Balance</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(permit.required_installments).map(([name, item]) => (
                        <tr key={name}>
                          <td>{name}</td>
                          <td>{money(item.amount_due)}</td>
                          <td>{money(item.amount_paid)}</td>
                          <td>{money(item.remaining_balance)}</td>
                          <td>
                            <span className={`student-status ${statusClass(item.status)}`}>
                              {item.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )
        })}
      </>
    )
  }

  function renderProfile() {
    return (
      <>
        <div className="student-page-heading">
          <div>
            <h2>My Profile</h2>
            <p>View your student account information.</p>
          </div>
        </div>

        <div className="student-panel">
          <div className="student-profile-avatar">
            {(user?.full_name || 'S').charAt(0).toUpperCase()}
          </div>
          <div className="student-details-grid">
            <div>
              <span>Full Name</span>
              <strong>{user?.full_name || '—'}</strong>
            </div>
            <div>
              <span>Student Number</span>
              <strong>{user?.student_number || 'Not available'}</strong>
            </div>
            <div>
              <span>Username</span>
              <strong>{user?.username || '—'}</strong>
            </div>
            <div>
              <span>Account Role</span>
              <strong>{user?.role || 'Student'}</strong>
            </div>
          </div>
        </div>
      </>
    )
  }

  function renderCurrentPage() {
    switch (page) {
      case 'dashboard': return renderDashboard()
      case 'assessment': return renderAssessment()
      case 'schedule': return renderSchedule()
      case 'payments': return renderPayments()
      case 'permit': return renderPermit()
      case 'profile': return renderProfile()
      default: return renderDashboard()
    }
  }

  return (
    <main className="student-app">
      {isStaging && <div className="staging">STAGING VERSION</div>}

      <div className="student-layout">
        <aside className={`student-sidebar ${menuOpen ? 'open' : ''}`}>
          <div className="student-brand">
            <div className="student-logo" aria-hidden="true">HM</div>

            <div>
              <h2>HulogMatrikula</h2>
              <span>Student Portal</span>
            </div>

            <button
              type="button"
              className="student-menu-toggle"
              aria-label="Menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <Icon name="menu" />
            </button>
          </div>

          <div className="student-sidebar-body">
            <nav className="student-navigation" aria-label="Student menu">
              {menuGroups.map(group => (
                <div className="sidebar-group" key={group.title}>
                  <span className="sidebar-group-title">{group.title}</span>

                  {group.ids.map(id => {
                    const item = pages.find(entry => entry.id === id)

                    return (
                      <button
                        key={item.id}
                        className={page === item.id ? 'active' : ''}
                        aria-current={page === item.id ? 'page' : undefined}
                        onClick={() => changePage(item.id)}
                      >
                        <Icon name={item.icon} />
                        {item.label}
                      </button>
                    )
                  })}
                </div>
              ))}
            </nav>

            <div className="student-user">
              <div className="student-avatar" aria-hidden="true">
                {(user?.full_name || 'S').charAt(0).toUpperCase()}
              </div>

              <div className="student-user-name">
                <strong>{user?.full_name || 'Student'}</strong>
                <span>Student</span>
              </div>

              <button className="student-logout" onClick={onLogout}>
                <Icon name="logout" />
                Log out
              </button>
            </div>
          </div>
        </aside>

        <section className="student-main-content">
          <header className="student-topbar">
            <span>HulogMatrikula: Tuition Installments</span>
            <span>{user?.full_name || 'Student'}</span>
          </header>

          <div className="student-content">
            {loading ? (
              <div className="student-panel">Loading your student records...</div>
            ) : error ? (
              <div className="student-panel student-error">{error}</div>
            ) : (
              renderCurrentPage()
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
