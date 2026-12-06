
import { useEffect, useState } from 'react'
import { api } from './api.js'
import Payments from './Payments.jsx'
import Students from './Students.jsx'
import ScheduleList from './ScheduleList.jsx'
import StudentRecords from './StudentRecords.jsx'
import './App.css'

const isStaging = window.location.hostname.includes('-dev.')

const money = (amount) =>
  new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
  }).format(Number(amount || 0))

const emptyForm = {
  student_id: '',
  academic_year: '',
  semester: 'first_semester',
  total_fees: '',
  description: '',
}

const emptyScheduleForm = {
  assessment_id: '',
  exam_period: 'prelim',
  amount_due: '',
  due_date: '',
}

const examPeriods = [
  { id: 'prelim', label: 'Prelim' },
  { id: 'midterm', label: 'Midterm' },
  { id: 'final', label: 'Final' },
]

const emptyTerms = () => ({
  prelim: { amount_due: '', due_date: '' },
  midterm: { amount_due: '', due_date: '' },
  final: { amount_due: '', due_date: '' },
})

// Divide an amount (in centavos) among the terms.
// The last term takes any leftover centavos, so the total stays exact.
function splitAmount(totalCents, periodIds) {
  const share = Math.floor(totalCents / periodIds.length)

  return Object.fromEntries(
    periodIds.map((id, index) => [
      id,
      index === periodIds.length - 1
        ? totalCents - share * (periodIds.length - 1)
        : share,
    ])
  )
}

// Sidebar icons: simple line drawings on a 24 x 24 grid.
const icons = {
  dashboard: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  students: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 7M18 15a6 6 0 0 1 4 6',
  assessments: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7',
  schedules: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
  payments: 'M3 6h18v13H3zM3 10h18M7 15h4',
  logout: 'M10 4H4v16h6M16 8l4 4-4 4M20 12H9',
  menu: 'M4 7h16M4 12h16M4 17h16',
  user: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  lock: 'M6 11h12v10H6zM8 11V8a4 4 0 0 1 8 0v3',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeoff: 'M3 3l18 18M10.6 5.1A9.6 9.6 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a9.8 9.8 0 0 0 4.4-1M9.9 9.9a3 3 0 0 0 4.2 4.2',
  signin: 'M14 4h6v16h-6M8 8l-4 4 4 4M4 12h11',
  cap: 'M2 9l10-5 10 5-10 5zM6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5M22 9v6',
}

function Icon({ name, size = 19 }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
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

// The cashier menu, grouped by purpose.
const menuGroups = [
  { title: 'Overview', links: [['dashboard', 'Dashboard']] },
  { title: 'Students', links: [['students', 'Student Records']] },
  {
    title: 'Billing',
    links: [
      ['assessments', 'Assessments'],
      ['schedules', 'Installment Schedules'],
      ['payments', 'Payments'],
    ],
  },
]

// assessments.php returns at most 100 rows at a time, so read every page.
async function fetchAllAssessments(filter = '') {
  const first = await api.get(`assessments.php?page=1&limit=100${filter}`)
  const all = first.data || []
  const totalPages = first.pagination?.total_pages || 1

  for (let page = 2; page <= totalPages; page++) {
    const result = await api.get(`assessments.php?page=${page}&limit=100${filter}`)
    all.push(...(result.data || []))
  }

  return all
}

export default function App() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [user, setUser] = useState(null)
  const [checkingSession, setCheckingSession] = useState(true)

  // Restore the last visited page after refreshing.
  const [page, setPage] = useState(() => {
    const savedPage = sessionStorage.getItem('hulogmatrikula_cashier_page')

    return ['dashboard', 'students', 'assessments', 'schedules', 'payments'].includes(savedPage)
      ? savedPage
      : 'dashboard'
  })

  // Remember the selected page while the cashier is logged in.
  useEffect(() => {
    if (user && user.role === 'cashier') {
      sessionStorage.setItem('hulogmatrikula_cashier_page', page)
    }
  }, [page, user])

  // Dashboard data
  const [dashboard, setDashboard] = useState({
    assessments: [],
    schedules: [],
    payments: [],
  })

  const [dashboardLoading, setDashboardLoading] = useState(false)
  const [dashboardError, setDashboardError] = useState('')

  // Assessment data
  const [assessments, setAssessments] = useState([])
  const [students, setStudents] = useState([])
  const [assessmentSearch, setAssessmentSearch] = useState('')
  const [assessmentLoading, setAssessmentLoading] = useState(false)
  const [assessmentError, setAssessmentError] = useState('')
  const [assessmentFormError, setAssessmentFormError] = useState('')
  const [assessmentMessage, setAssessmentMessage] = useState('')

  const [showForm, setShowForm] = useState(false)
  const [editingAssessment, setEditingAssessment] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [formLoading, setFormLoading] = useState(false)

  // Installment Schedule data
  const [schedules, setSchedules] = useState([])
  const [scheduleAssessments, setScheduleAssessments] = useState([])
  const [scheduleLoading, setScheduleLoading] = useState(false)
  const [scheduleError, setScheduleError] = useState('')
  const [scheduleFormError, setScheduleFormError] = useState('')
  const [scheduleMessage, setScheduleMessage] = useState('')

  const [showScheduleForm, setShowScheduleForm] = useState(false)
  const [editingSchedule, setEditingSchedule] = useState(null)
  const [scheduleForm, setScheduleForm] = useState(emptyScheduleForm)
  const [scheduleFormLoading, setScheduleFormLoading] = useState(false)
  // Set when the form is opened from a row on the Assessments page.
  const [presetAssessment, setPresetAssessment] = useState(null)
  // Inputs for the three terms when creating schedules.
  const [terms, setTerms] = useState(emptyTerms)
  // Terms already in the database. null means "not checked yet".
  const [existingTerms, setExistingTerms] = useState(null)
  const [termsCheck, setTermsCheck] = useState(0)
  // Saved schedules used by the Assessments table. null means "not loaded".
  const [rowSchedules, setRowSchedules] = useState(null)
  const [viewAssessment, setViewAssessment] = useState(null)
  const [schedulePayments, setSchedulePayments] = useState([])

  // Small screens only: the menu is hidden behind a button.
  const [menuOpen, setMenuOpen] = useState(false)

  // Assessments that still have a balance, for the Create Schedule list.
  // null means "still loading".
  const [outstanding, setOutstanding] = useState(null)

  // Restore PHP session after refresh.
  useEffect(() => {
    async function checkSession() {
      try {
        const result = await api.get('reload.php')
        setUser(result.user)
      } catch {
        setUser(null)
      } finally {
        setCheckingSession(false)
      }
    }

    checkSession()
  }, [])

  async function handleLogin(e) {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const result = await api.post('login.php', {
        username,
        password,
      })

      setUser(result.user)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleLogout() {
    try {
      await api.post('logout.php', {})

      sessionStorage.removeItem('hulogmatrikula_cashier_page')

      setUser(null)
      setUsername('')
      setPassword('')
      setPage('dashboard')
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }

  // Load dashboard data.
  useEffect(() => {
    if (!user || user.role !== 'cashier' || page !== 'dashboard') return

    async function loadDashboard() {
      setDashboardLoading(true)
      setDashboardError('')

      try {
        const firstPage = await api.get(
          'assessments.php?page=1&limit=100'
        )

        const allAssessments = firstPage.data || []
        const totalPages = firstPage.pagination?.total_pages || 1

        for (let currentPage = 2; currentPage <= totalPages; currentPage++) {
          const result = await api.get(
            `assessments.php?page=${currentPage}&limit=100`
          )

          allAssessments.push(...(result.data || []))
        }

        const [scheduleResult, paymentResult] = await Promise.all([
          api.get('installment_schedules.php'),
          api.get('payments.php'),
        ])

        setDashboard({
          assessments: allAssessments,
          schedules: scheduleResult.data || [],
          payments: paymentResult.data || [],
        })
      } catch (err) {
        setDashboardError(err.message)
      } finally {
        setDashboardLoading(false)
      }
    }

    loadDashboard()
  }, [user, page])

  // Load students and assessments when the Assessments page is opened.
  useEffect(() => {
    if (!user || user.role !== 'cashier' || page !== 'assessments') return

    loadAssessments()
    loadStudents()
  }, [user, page])

  // Load schedules when the Installment Schedules page is opened.
  useEffect(() => {
    if (!user || user.role !== 'cashier' || page !== 'schedules') return

    loadSchedules()
  }, [user, page])

  // Ask the database which terms the selected assessment already has.
  useEffect(() => {
    setExistingTerms(null)

    const id = scheduleForm.assessment_id
    if (!showScheduleForm || editingSchedule || !id) return

    let active = true

    api
      .get(`installment_schedules.php?assessment_id=${encodeURIComponent(id)}`)
      .then((result) => {
        if (!active) return

        const saved = result.data || []
        setExistingTerms(saved)

        // Automatically divide the unscheduled fees among the missing terms.
        const assessment =
          presetAssessment ||
          outstanding?.find((item) => Number(item.id) === Number(id))

        const missing = examPeriods
          .map((period) => period.id)
          .filter((periodId) => !saved.some((item) => item.exam_period === periodId))

        const remaining = saved
          .filter((item) => item.status === 'active')
          .reduce(
            (cents, item) => cents - Math.round(Number(item.amount_due) * 100),
            Math.round(Number(assessment?.total_fees || 0) * 100)
          )

        // Too little left to give every missing term at least one centavo.
        if (missing.length === 0 || remaining < missing.length) return

        const shares = splitAmount(remaining, missing)

        setTerms((current) => {
          const next = { ...current }

          missing.forEach((periodId) => {
            next[periodId] = {
              ...next[periodId],
              amount_due: (shares[periodId] / 100).toFixed(2),
            }
          })

          return next
        })
      })
      .catch((err) => {
        if (active) setScheduleFormError(err.message)
      })

    return () => {
      active = false
    }
  }, [showScheduleForm, editingSchedule, scheduleForm.assessment_id, termsCheck])

  async function loadAssessments(search = assessmentSearch) {
    setAssessmentLoading(true)
    setAssessmentError('')
    setRowSchedules(null)

    try {
      const [result, scheduleResult] = await Promise.all([
        api.get(
          `assessments.php?page=1&limit=100&search=${encodeURIComponent(search)}`
        ),
        api.get('installment_schedules.php'),
      ])

      setAssessments(result.data || [])
      setRowSchedules(scheduleResult.data || [])
    } catch (err) {
      setAssessmentError(err.message)
    } finally {
      setAssessmentLoading(false)
    }
  }

  async function loadStudents() {
    try {
      const result = await api.get('students.php')
      setStudents(result.data || [])
    } catch (err) {
      setAssessmentError(err.message)
    }
  }

  // Assessment functions
  function openCreateForm() {
    setEditingAssessment(null)
    setForm(emptyForm)
    setAssessmentMessage('')
    setAssessmentError('')
    setAssessmentFormError('')
    setShowForm(true)
  }

  function openEditForm(assessment) {
    setEditingAssessment(assessment)

    setForm({
      student_id: assessment.student_id,
      academic_year: assessment.academic_year,
      semester: assessment.semester,
      total_fees: assessment.total_fees,
      description: assessment.description || '',
    })

    setAssessmentMessage('')
    setAssessmentError('')
    setAssessmentFormError('')
    setShowForm(true)
  }

  function closeForm() {
    setShowForm(false)
    setEditingAssessment(null)
    setForm(emptyForm)
    setAssessmentFormError('')
  }

  async function handleAssessmentSubmit(e) {
    e.preventDefault()
    setFormLoading(true)
    setAssessmentFormError('')
    setAssessmentMessage('')

    try {
      const payload = {
        ...form,
        student_id: Number(form.student_id),
        total_fees: Number(form.total_fees),
      }

      if (editingAssessment) {
        await api.put('assessments.php', {
          ...payload,
          id: editingAssessment.id,
        })

        setAssessmentMessage('Assessment updated successfully.')
      } else {
        await api.post('assessments.php', payload)

        setAssessmentMessage('Assessment created successfully.')
      }

      closeForm()
      await loadAssessments()
    } catch (err) {
      setAssessmentFormError(err.message || 'Unable to save the assessment.')
    } finally {
      setFormLoading(false)
    }
  }

  async function handleCancelAssessment(id) {
    const confirmed = window.confirm(
      'Are you sure you want to cancel this assessment?'
    )

    if (!confirmed) return

    setAssessmentError('')
    setAssessmentMessage('')

    try {
      await api.del('assessments.php', { id })

      setAssessmentMessage('Assessment cancelled successfully.')

      await loadAssessments()
    } catch (err) {
      setAssessmentError(err.message)
    }
  }

  // Load installment schedules and their related assessments.
  async function loadSchedules() {
    setScheduleLoading(true)
    setScheduleError('')

    try {
      const [scheduleResult, allAssessments, paymentResult] = await Promise.all([
        api.get('installment_schedules.php'),
        fetchAllAssessments(),
        api.get('payments.php'),
      ])

      setSchedules(scheduleResult.data || [])
      setScheduleAssessments(allAssessments)
      setSchedulePayments(paymentResult.data || [])
    } catch (err) {
      setScheduleError(err.message)
    } finally {
      setScheduleLoading(false)
    }
  }

  // Pass an assessment to pre-select it, or nothing to choose one manually.
  function openCreateScheduleForm(assessment = null) {
    setEditingSchedule(null)
    setPresetAssessment(assessment)
    setTerms(emptyTerms())
    setScheduleForm({
      ...emptyScheduleForm,
      assessment_id: assessment ? String(assessment.id) : '',
    })
    setAssessmentMessage('')
    setAssessmentError('')
    setScheduleError('')
    setScheduleFormError('')
    setScheduleMessage('')
    setShowScheduleForm(true)

    // Ask the server again every time the form opens.
    if (!assessment) loadOutstanding()
  }

  // The server leaves out fully paid assessments.
  async function loadOutstanding() {
    setOutstanding(null)

    try {
      setOutstanding(await fetchAllAssessments('&outstanding=1'))
    } catch (err) {
      setOutstanding([])
      setScheduleFormError(err.message)
    }
  }

  function openEditScheduleForm(schedule) {
    setEditingSchedule(schedule)
    setPresetAssessment(null)

    setScheduleForm({
      assessment_id: String(schedule.assessment_id),
      exam_period: schedule.exam_period,
      amount_due: schedule.amount_due,
      due_date: schedule.due_date,
    })

    setScheduleError('')
    setScheduleFormError('')
    setScheduleMessage('')
    setShowScheduleForm(true)
  }

  function closeScheduleForm() {
    setShowScheduleForm(false)
    setEditingSchedule(null)
    setPresetAssessment(null)
    setScheduleForm(emptyScheduleForm)
    setScheduleFormError('')
  }

  async function handleScheduleSubmit(e) {
    e.preventDefault()
    setScheduleFormLoading(true)
    setScheduleFormError('')
    setScheduleMessage('')

    try {
      const assessmentId = Number(scheduleForm.assessment_id)

      if (editingSchedule) {
        await api.put('installment_schedules.php', {
          id: Number(editingSchedule.id),
          assessment_id: assessmentId,
          exam_period: scheduleForm.exam_period,
          amount_due: Number(scheduleForm.amount_due),
          due_date: scheduleForm.due_date,
        })

        setScheduleMessage('Installment schedule updated successfully.')
      } else {
        await api.post('installment_schedules.php', {
          assessment_id: assessmentId,
          schedules: missingPeriods.map((period) => ({
            exam_period: period.id,
            amount_due: Number(terms[period.id].amount_due),
            due_date: terms[period.id].due_date,
          })),
        })

        setScheduleMessage('Installment schedules created successfully.')
      }

      closeScheduleForm()

      // Reload from the database so the screen shows the saved records.
      if (page === 'assessments') {
        setAssessmentMessage('Installment schedules created successfully.')
        await loadAssessments()
      } else {
        await loadSchedules()
      }
    } catch (err) {
      setScheduleFormError(err.message || 'Unable to save the installment schedule.')
      // Check the database again in case the records changed.
      setTermsCheck((count) => count + 1)
    } finally {
      setScheduleFormLoading(false)
    }
  }

  // Saved terms of one assessment (cancelled ones count too), in exam order.
  const savedTermsOf = (assessmentId) =>
    examPeriods
      .map((period) =>
        rowSchedules?.find(
          (item) =>
            Number(item.assessment_id) === Number(assessmentId) &&
            item.exam_period === period.id
        )
      )
      .filter(Boolean)

  // Choices in the Student Assessment list.
  const scheduleChoices = presetAssessment
    ? [presetAssessment]
    : editingSchedule
      ? scheduleAssessments.filter(
          (item) => Number(item.id) === Number(editingSchedule.assessment_id)
        )
      : outstanding || []

  // Values used by the create schedule form.
  const formAssessment =
    presetAssessment ||
    scheduleChoices.find(
      (item) => Number(item.id) === Number(scheduleForm.assessment_id)
    )

  const findExistingTerm = (periodId) =>
    existingTerms?.find((item) => item.exam_period === periodId)

  const missingPeriods = existingTerms
    ? examPeriods.filter((period) => !findExistingTerm(period.id))
    : []

  // Due dates cannot be earlier than the first year of the academic year.
  const minDueDate = formAssessment
    ? `${formAssessment.academic_year.slice(0, 4)}-01-01`
    : undefined

  // Add in centavos to avoid decimal rounding errors.
  const toCents = (value) => Math.round(Number(value || 0) * 100)

  const plannedCents =
    (existingTerms || [])
      .filter((item) => item.status === 'active')
      .reduce((sum, item) => sum + toCents(item.amount_due), 0) +
    missingPeriods.reduce(
      (sum, period) => sum + toCents(terms[period.id].amount_due),
      0
    )

  const remainingCents = toCents(formAssessment?.total_fees) - plannedCents
  const exceedsFees = !!formAssessment && remainingCents < 0

  const noAmount = missingPeriods.some(
    (period) => !terms[period.id].amount_due
  )

  const cannotCreate =
    !editingSchedule &&
    (missingPeriods.length === 0 || exceedsFees || noAmount)

  if (checkingSession) {
    return (
      <main className="app">
        {isStaging && <div className="staging">STAGING VERSION</div>}
        <p className="loading-message">Checking your session...</p>
      </main>
    )
  }

if (user && user.role === 'student') {
  return (
    <Students
      user={user}
      onLogout={handleLogout}
      isStaging={isStaging}
    />
  )
}

  // Cashier dashboard.
  if (user) {
    const activeAssessments = dashboard.assessments.filter(
      (item) => item.status === 'active'
    )

    const activeSchedules = dashboard.schedules.filter(
      (item) => item.status === 'active'
    )

    const postedPayments = dashboard.payments.filter(
      (item) => item.status === 'posted'
    )

    const totalCollected = postedPayments.reduce(
      (sum, payment) => sum + Number(payment.amount_paid || 0),
      0
    )

    const totalScheduled = activeSchedules.reduce(
      (sum, schedule) => sum + Number(schedule.amount_due || 0),
      0
    )

    const totalOutstanding = activeSchedules.reduce((sum, schedule) => {
      const paid = postedPayments
        .filter(
          (payment) =>
            Number(payment.schedule_id) === Number(schedule.id)
        )
        .reduce(
          (paymentSum, payment) =>
            paymentSum + Number(payment.amount_paid || 0),
          0
        )

      return sum + Math.max(
        0,
        Number(schedule.amount_due) - paid
      )
    }, 0)

    const recentPayments = [...postedPayments]
      .sort(
        (a, b) =>
          new Date(b.payment_date) - new Date(a.payment_date)
      )
      .slice(0, 5)

    return (
      <main className="app">
        {isStaging && <div className="staging">STAGING VERSION</div>}

        <div className="cashier-layout">
          <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
            <div className="sidebar-brand">
              <div className="sidebar-logo" aria-hidden="true">HM</div>

              <div>
                <h2>HulogMatrikula</h2>
                <p>Tuition Installment System</p>
              </div>

              <button
                type="button"
                className="sidebar-toggle"
                aria-label="Menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(!menuOpen)}
              >
                <Icon name="menu" />
              </button>
            </div>

            <div className="sidebar-body">
              <nav aria-label="Cashier menu">
                {menuGroups.map((group) => (
                  <div className="sidebar-group" key={group.title}>
                    <span className="sidebar-group-title">{group.title}</span>

                    {group.links.map(([id, label]) => (
                      <a
                        key={id}
                        href={`#${id}`}
                        className={page === id ? 'active' : ''}
                        aria-current={page === id ? 'page' : undefined}
                        onClick={() => {
                          setPage(id)
                          setMenuOpen(false)
                        }}
                      >
                        <Icon name={id} />
                        {label}
                      </a>
                    ))}
                  </div>
                ))}
              </nav>

              <div className="sidebar-user">
                <div className="sidebar-avatar" aria-hidden="true">
                  {(user.full_name || 'C').charAt(0).toUpperCase()}
                </div>

                <div className="sidebar-name">
                  <strong>{user.full_name}</strong>
                  <span>Cashier</span>
                </div>

                <button type="button" onClick={handleLogout}>
                  <Icon name="logout" />
                  Log out
                </button>
              </div>
            </div>
          </aside>

          <section className="main-content">
            {page === 'dashboard' && (
              <>
                <header className="dashboard-header">
                  <div>
                    <h1>Dashboard</h1>
                    <p>Welcome back, {user.full_name}!</p>
                  </div>

                  <span className="role-label">Cashier Account</span>
                </header>

                {dashboardLoading && (
                  <p className="loading-message">
                    Loading dashboard data...
                  </p>
                )}

                {dashboardError && (
                  <p className="error">{dashboardError}</p>
                )}

                {!dashboardLoading && (
                  <>
                    <section className="stats-grid">
                      <article className="stat-card">
                        <span>Active Assessments</span>
                        <h2>{activeAssessments.length}</h2>
                        <p>Currently active</p>
                      </article>

                      <article className="stat-card">
                        <span>Total Collected</span>
                        <h2>{money(totalCollected)}</h2>
                        <p>Posted payments only</p>
                      </article>

                      <article className="stat-card">
                        <span>Outstanding Balance</span>
                        <h2>{money(totalOutstanding)}</h2>
                        <p>Remaining scheduled balance</p>
                      </article>

                      <article className="stat-card">
                        <span>Scheduled Fees</span>
                        <h2>{money(totalScheduled)}</h2>
                        <p>Active installment schedules</p>
                      </article>
                    </section>

                    <section className="dashboard-panel">
                      <div className="panel-heading">
                        <div>
                          <h2>Recent Payments</h2>
                          <p>Latest posted payment transactions</p>
                        </div>
                      </div>

                      {recentPayments.length === 0 ? (
                        <p className="empty-message">
                          No posted payments found.
                        </p>
                      ) : (
                        <div className="table-wrapper">
                          <table>
                            <thead>
                              <tr>
                                <th>Receipt No.</th>
                                <th>Student</th>
                                <th>Exam Period</th>
                                <th>Payment Date</th>
                                <th>Amount</th>
                              </tr>
                            </thead>

                            <tbody>
                              {recentPayments.map((payment) => (
                                <tr key={payment.id}>
                                  <td>{payment.receipt_number}</td>
                                  <td>{payment.student_name}</td>
                                  <td>{payment.exam_period}</td>
                                  <td>
                                    {new Date(
                                      payment.payment_date
                                    ).toLocaleDateString('en-PH')}
                                  </td>
                                  <td>{money(payment.amount_paid)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    <section className="dashboard-panel">
                      <div className="panel-heading">
                        <div>
                          <h2>Assessment Overview</h2>
                          <p>Active student assessments</p>
                        </div>
                      </div>

                      <p className="overview-count">
                        {activeAssessments.length} active assessment(s)
                      </p>
                    </section>
                  </>
                )}
              </>
            )}

            {page === 'students' && <StudentRecords />}

            {page === 'assessments' && (
              <>
                <header className="dashboard-header">
                  <div>
                    <h1>Assessments</h1>
                    <p>Manage student tuition assessments.</p>
                  </div>

                  <button
                    className="primary-button"
                    onClick={openCreateForm}
                  >
                    + Create Assessment
                  </button>
                </header>

                {assessmentMessage && (
                  <p className="success-message">
                    {assessmentMessage}
                  </p>
                )}

                {assessmentError && !showForm && (
                  <p className="error">{assessmentError}</p>
                )}

                <section className="dashboard-panel">
                  <div className="assessment-toolbar">
                    <input
                      type="search"
                      placeholder="Search student, number, or academic year..."
                      value={assessmentSearch}
                      onChange={(e) =>
                        setAssessmentSearch(e.target.value)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') loadAssessments()
                      }}
                    />

                    <button
                      className="secondary-button"
                      onClick={() => loadAssessments()}
                    >
                      Search
                    </button>

                    <button
                      className="secondary-button"
                      onClick={() => {
                        setAssessmentSearch('')
                        loadAssessments('')
                      }}
                    >
                      Clear
                    </button>
                  </div>

                  {assessmentLoading ? (
                    <p className="loading-message">
                      Loading assessments...
                    </p>
                  ) : assessments.length === 0 ? (
                    <p className="empty-message">
                      No assessments found.
                    </p>
                  ) : (
                    <div className="table-wrapper">
                      <table>
                        <thead>
                          <tr>
                            <th>Student</th>
                            <th>Student Number</th>
                            <th>Academic Year</th>
                            <th>Semester</th>
                            <th>Total Fees</th>
                            <th>Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>

                        <tbody>
                          {assessments.map((assessment) => (
                            <tr key={assessment.id}>
                              <td>{assessment.student_name}</td>
                              <td>{assessment.student_number}</td>
                              <td>{assessment.academic_year}</td>
                              <td>
                                {assessment.semester.replaceAll('_', ' ')}
                              </td>
                              <td>{money(assessment.total_fees)}</td>
                              <td>
                                <span
                                  className={`status-label ${assessment.status}`}
                                >
                                  {assessment.status}
                                </span>
                              </td>
                              <td>
                                {assessment.status === 'active' ? (
                                  <div className="action-buttons">
                                    {rowSchedules &&
                                      (savedTermsOf(assessment.id).length === 3 ? (
                                        <button
                                          className="primary-button"
                                          onClick={() =>
                                            setViewAssessment(assessment)
                                          }
                                        >
                                          View Schedule
                                        </button>
                                      ) : (
                                        <button
                                          className="primary-button"
                                          onClick={() =>
                                            openCreateScheduleForm(assessment)
                                          }
                                        >
                                          {savedTermsOf(assessment.id).length > 0
                                            ? 'Complete Schedule'
                                            : 'Create Schedule'}
                                        </button>
                                      ))}

                                    {/* Not allowed once schedules exist. */}
                                    {rowSchedules &&
                                      savedTermsOf(assessment.id).length === 0 && (
                                        <>
                                          <button
                                            className="edit-button"
                                            onClick={() =>
                                              openEditForm(assessment)
                                            }
                                          >
                                            Edit
                                          </button>

                                          <button
                                            className="cancel-button"
                                            onClick={() =>
                                              handleCancelAssessment(assessment.id)
                                            }
                                          >
                                            Cancel
                                          </button>
                                        </>
                                      )}
                                  </div>
                                ) : (
                                  <span>—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {showForm && (
                  <div className="modal-overlay">
                    <section className="assessment-modal">
                      <div className="panel-heading">
                        <div>
                          <h2>
                            {editingAssessment
                              ? 'Edit Assessment'
                              : 'Create Assessment'}
                          </h2>

                          <p>
                            Enter the student's assessment information.
                          </p>
                        </div>

                        <button
                          className="close-button"
                          onClick={closeForm}
                          type="button"
                        >
                          ×
                        </button>
                      </div>

                      <form
                        className="assessment-form"
                        onSubmit={handleAssessmentSubmit}
                      >
                        {assessmentFormError && (
                          <p className="error" role="alert">
                            {assessmentFormError}
                          </p>
                        )}

                        <label>Student</label>

                        <select
                          value={form.student_id}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              student_id: e.target.value,
                            })
                          }
                          required
                          disabled={!!editingAssessment}
                        >
                          <option value="">Select a student</option>

                          {students.map((student) => (
                            <option key={student.id} value={student.id}>
                              {student.full_name} ({student.student_number})
                            </option>
                          ))}
                        </select>

                        <label>Academic Year</label>

                        <input
                          type="text"
                          placeholder="2026-2027"
                          value={form.academic_year}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              academic_year: e.target.value,
                            })
                          }
                          pattern="\d{4}-\d{4}"
                          title="Use the format YYYY-YYYY, for example 2026-2027."
                          required
                        />

                        <label>Semester</label>

                        <select
                          value={form.semester}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              semester: e.target.value,
                            })
                          }
                          required
                        >
                          <option value="first_semester">
                            First Semester
                          </option>
                          <option value="second_semester">
                            Second Semester
                          </option>
                          <option value="summer">Summer</option>
                        </select>

                        <label>Total Fees (PHP)</label>

                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          placeholder="Enter total fees"
                          value={form.total_fees}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              total_fees: e.target.value,
                            })
                          }
                          required
                        />

                        <label>Description (Optional)</label>

                        <textarea
                          rows="3"
                          placeholder="Enter assessment description"
                          value={form.description}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              description: e.target.value,
                            })
                          }
                        />

                        <div className="modal-actions">
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={closeForm}
                          >
                            Close
                          </button>

                          <button
                            type="submit"
                            className="primary-button"
                            disabled={formLoading}
                          >
                            {formLoading
                              ? 'Saving...'
                              : editingAssessment
                                ? 'Save Changes'
                                : 'Create Assessment'}
                          </button>
                        </div>
                      </form>
                    </section>
                  </div>
                )}
              </>
            )}

            {/* INSTALLMENT SCHEDULES PAGE */}
            {page === 'schedules' && (
              <>
                <header className="dashboard-header">
                  <div>
                    <h1>Installment Schedules</h1>
                    <p>
                      Manage student Prelim, Midterm, and Final installments.
                    </p>
                  </div>

                  <button
                    className="primary-button"
                    onClick={() => openCreateScheduleForm()}
                  >
                    + Create Schedule
                  </button>
                </header>

                {scheduleMessage && (
                  <p className="success-message">
                    {scheduleMessage}
                  </p>
                )}

                {scheduleError && !showScheduleForm && (
                  <p className="error">{scheduleError}</p>
                )}

                <section className="dashboard-panel">
                  {scheduleLoading && (
                    <p className="loading-message">
                      Loading installment schedules...
                    </p>
                  )}

                  {/* Stays mounted while reloading so filters are kept. */}
                  <div hidden={scheduleLoading}>
                    <ScheduleList
                      schedules={schedules}
                      assessments={scheduleAssessments}
                      payments={schedulePayments}
                      onEdit={openEditScheduleForm}
                    />
                  </div>
                </section>
              </>
            )}

            {/* VIEW SCHEDULE (read only) */}
            {viewAssessment && page === 'assessments' && (
              <div className="modal-overlay">
                <section className="assessment-modal">
                  <div className="panel-heading">
                    <div>
                      <h2>Installment Schedule</h2>
                      <p>
                        {viewAssessment.student_name} (
                        {viewAssessment.student_number}) -{' '}
                        {viewAssessment.academic_year},{' '}
                        {viewAssessment.semester.replaceAll('_', ' ')}
                      </p>
                    </div>

                    <button
                      className="close-button"
                      type="button"
                      onClick={() => setViewAssessment(null)}
                    >
                      ×
                    </button>
                  </div>

                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th>Period</th>
                          <th>Amount</th>
                          <th>Due Date</th>
                          <th>Payment</th>
                          <th>Schedule</th>
                        </tr>
                      </thead>

                      <tbody>
                        {savedTermsOf(viewAssessment.id).map((item) => (
                          <tr key={item.id}>
                            <td>
                              {examPeriods.find((p) => p.id === item.exam_period)
                                ?.label}
                            </td>
                            <td>{money(item.amount_due)}</td>
                            <td>
                              {new Date(
                                `${item.due_date}T00:00:00`
                              ).toLocaleDateString('en-PH')}
                            </td>
                            <td>{item.payment_status}</td>
                            <td>{item.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}

            {/* CREATE / EDIT SCHEDULE MODAL (used by Assessments and Schedules) */}
            {showScheduleForm && (
              <div className="modal-overlay">
                <section className="assessment-modal">
                  <div className="panel-heading">
                    <div>
                      <h2>
                        {editingSchedule
                          ? 'Edit Installment Schedule'
                          : 'Create Installment Schedule'}
                      </h2>

                      <p>
                        Enter the installment schedule information.
                      </p>
                    </div>

                    <button
                      className="close-button"
                      type="button"
                      onClick={closeScheduleForm}
                    >
                      ×
                    </button>
                  </div>

                  <form
                    className="assessment-form"
                    onSubmit={handleScheduleSubmit}
                  >
                    {scheduleFormError && (
                      <p className="error" role="alert">
                        {scheduleFormError}
                      </p>
                    )}

                    <label>Student Assessment</label>

                    <select
                      value={scheduleForm.assessment_id}
                      onChange={(e) => {
                        setScheduleForm({
                          ...scheduleForm,
                          assessment_id: e.target.value,
                        })
                        setTerms(emptyTerms())
                        setScheduleFormError('')
                      }}
                      required
                      disabled={!!editingSchedule || !!presetAssessment}
                    >
                      <option value="">
                        {!presetAssessment && !editingSchedule && !outstanding
                          ? 'Loading students...'
                          : 'Select an assessment'}
                      </option>

                      {scheduleChoices.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.student_name} ({item.student_number}) -{' '}
                          {item.academic_year},{' '}
                          {item.semester.replaceAll('_', ' ')}
                        </option>
                      ))}
                    </select>

                    {!presetAssessment &&
                      !editingSchedule &&
                      outstanding &&
                      !scheduleFormError && (
                        <p className="empty-message">
                          {outstanding.length === 0
                            ? 'There are no assessments with an unpaid balance.'
                            : 'Fully paid assessments are not listed.'}
                        </p>
                      )}

                    {editingSchedule ? (
                      <>
                        <label>Exam Period</label>

                        <select
                          value={scheduleForm.exam_period}
                          onChange={(e) =>
                            setScheduleForm({
                              ...scheduleForm,
                              exam_period: e.target.value,
                            })
                          }
                          required
                          disabled={!!editingSchedule}
                        >
                          <option value="prelim">Prelim</option>
                          <option value="midterm">Midterm</option>
                          <option value="final">Final</option>
                        </select>

                        <label>Amount Due (PHP)</label>

                        <input
                          type="number"
                          value={scheduleForm.amount_due}
                          readOnly
                          className="readonly-input"
                        />

                        <label>Due Date</label>

                        <input
                          type="date"
                          min={minDueDate}
                          value={scheduleForm.due_date}
                          onChange={(e) =>
                            setScheduleForm({
                              ...scheduleForm,
                              due_date: e.target.value,
                            })
                          }
                          required
                        />
                      </>
                    ) : (
                      <>
                        {scheduleForm.assessment_id && !existingTerms && !scheduleFormError && (
                          <p className="loading-message">
                            Checking existing schedules...
                          </p>
                        )}

                        {existingTerms && formAssessment && (
                          <>
                            {examPeriods.map((period) => {
                              const saved = findExistingTerm(period.id)

                              return (
                                <fieldset
                                  key={period.id}
                                  style={{
                                    border: '1px solid #dce2eb',
                                    borderRadius: 8,
                                    padding: 12,
                                  }}
                                >
                                  <legend>
                                    <strong>{period.label}</strong>
                                  </legend>

                                  {saved ? (
                                    <p className="empty-message">
                                      Already exists ({saved.status}):{' '}
                                      {money(saved.amount_due)}, due{' '}
                                      {saved.due_date}
                                    </p>
                                  ) : (
                                    <>
                                      <label htmlFor={`${period.id}-amount`}>
                                        Amount Due (PHP)
                                      </label>

                                      <input
                                        id={`${period.id}-amount`}
                                        type="number"
                                        value={terms[period.id].amount_due}
                                        readOnly
                                        className="readonly-input"
                                      />

                                      <label htmlFor={`${period.id}-date`}>
                                        Due Date
                                      </label>

                                      <input
                                        id={`${period.id}-date`}
                                        type="date"
                                        min={minDueDate}
                                        value={terms[period.id].due_date}
                                        onChange={(e) =>
                                          setTerms({
                                            ...terms,
                                            [period.id]: {
                                              ...terms[period.id],
                                              due_date: e.target.value,
                                            },
                                          })
                                        }
                                        required
                                      />
                                    </>
                                  )}
                                </fieldset>
                              )
                            })}

                            <p className={exceedsFees ? 'error' : 'overview-count'}>
                              Total fees: {money(formAssessment.total_fees)}.
                              Scheduled: {money(plannedCents / 100)}.{' '}
                              {exceedsFees
                                ? `Over by ${money(-remainingCents / 100)}.`
                                : `Not yet scheduled: ${money(remainingCents / 100)}.`}
                            </p>

                            {missingPeriods.length > 0 && noAmount && (
                              <p className="error">
                                There are no remaining fees to schedule.
                              </p>
                            )}

                            {missingPeriods.length === 0 && (
                              <p className="empty-message">
                                All three terms already exist.
                              </p>
                            )}
                          </>
                        )}
                      </>
                    )}

                    <div className="modal-actions">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={closeScheduleForm}
                      >
                        Close
                      </button>

                      <button
                        type="submit"
                        className="primary-button"
                        disabled={scheduleFormLoading || cannotCreate}
                      >
                        {scheduleFormLoading
                          ? 'Saving...'
                          : editingSchedule
                            ? 'Save Changes'
                            : 'Create Schedules'}
                      </button>
                    </div>
                  </form>
                </section>
              </div>
            )}

            {/* PAYMENTS PAGE */}
            {page === 'payments' && <Payments />}
          </section>
        </div>
      </main>
    )
  }

  // Login page.
  return (
    <main className="app login-screen">
      {isStaging && <div className="staging">STAGING VERSION</div>}

      <section className="login-card">
        <div className="login-logo">
          <svg viewBox="0 0 120 84" aria-hidden="true">
            <path d="M8 62c14-6 30-6 52 4 22-10 38-10 52-4v6c-14-5-30-4-52 6-22-10-38-11-52-6z" fill="#e3c25b" />
            <path d="M60 6L24 24l36 18 36-18z" fill="#0b3d24" />
            <path d="M36 36v14c0 6 11 12 24 12s24-6 24-12V36L60 46z" fill="#16803c" />
            <path d="M96 24v22" stroke="#0b3d24" strokeWidth="3" strokeLinecap="round" />
            <circle cx="96" cy="50" r="4" fill="#0b3d24" />
          </svg>

          <h1 className="login-wordmark">
            Hulog<span>Matrikula</span>
          </h1>
          <p className="login-tagline">Tuition Installment Management System</p>
        </div>

        <h2>Welcome Back!</h2>
        <p className="subtitle">Sign in to access your account.</p>
        <div className="login-accent" />

        <form onSubmit={handleLogin}>
          <label htmlFor="login-username">
            <Icon name="user" size={17} />
            Username
          </label>

          <div className="login-field">
            <Icon name="user" size={18} />
            <input
              id="login-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter your username"
              autoComplete="username"
              required
            />
          </div>

          <label htmlFor="login-password">
            <Icon name="lock" size={17} />
            Password
          </label>

          <div className="login-field">
            <Icon name="lock" size={18} />
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              autoComplete="current-password"
              required
            />

            <button
              type="button"
              className="password-toggle"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword(!showPassword)}
            >
              <Icon name={showPassword ? 'eye' : 'eyeoff'} size={19} />
            </button>
          </div>

          {error && <p className="error">{error}</p>}

          <button type="submit" className="login-submit" disabled={loading}>
            <Icon name="signin" size={20} />
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="demo-accounts">
          <h3>Demo Accounts</h3>
          <p>
            <Icon name="cap" size={18} />
            <span>
              <strong>Cashier:</strong> admin / admin@123
            </span>
          </p>
          <p>
            <Icon name="cap" size={18} />
            <span>
              <strong>Student:</strong> 2026-0001 / student@123
            </span>
          </p>
          <p>
            <Icon name="cap" size={18} />
            <span>
              <strong>Student:</strong> 2026-0002 / student@123
            </span>
          </p>
        </div>

        <p className="footer">HulogMatrikula © 2026</p>
      </section>
    </main>
  )
}
