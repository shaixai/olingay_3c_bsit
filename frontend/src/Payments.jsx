import { useEffect, useMemo, useState } from 'react'
import { api } from './api.js'

const money = (amount) =>
  new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
  }).format(Number(amount || 0))

function localDateTime() {
  const now = new Date()
  const offset = now.getTimezoneOffset() * 60000

  return new Date(now.getTime() - offset)
    .toISOString()
    .slice(0, 16)
}

function toMySQLDateTime(value) {
  if (!value) return ''

  const normalized = value.replace('T', ' ')

  return normalized.length === 16
    ? `${normalized}:00`
    : normalized
}

function generateReceiptNumber(existingPayments = []) {
  const now = new Date()

  const datePart = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('')

  const timePart = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('')

  const existingNumbers = new Set(
    existingPayments.map((payment) => payment.receipt_number)
  )

  let receiptNumber

  do {
    let randomPart

    if (globalThis.crypto?.getRandomValues) {
      const values = new Uint32Array(1)
      globalThis.crypto.getRandomValues(values)
      randomPart = String(values[0] % 10000).padStart(4, '0')
    } else {
      randomPart = String(
        Math.floor(Math.random() * 10000)
      ).padStart(4, '0')
    }

    receiptNumber = `HM-${datePart}-${timePart}-${randomPart}`
  } while (existingNumbers.has(receiptNumber))

  return receiptNumber
}

function formatDate(value) {
  if (!value) return '—'

  const date = new Date(String(value).replace(' ', 'T'))

  if (Number.isNaN(date.getTime())) return value

  return date.toLocaleString('en-PH')
}

function emptyPaymentForm(receiptNumber = '') {
  return {
    schedule_id: '',
    receipt_number: receiptNumber,
    amount_paid: '',
    payment_method: 'cash',
    payment_date: localDateTime(),
    remarks: '',
  }
}

export default function Payments() {
  const [payments, setPayments] = useState([])
  const [schedules, setSchedules] = useState([])
  const [assessments, setAssessments] = useState([])

  const [loading, setLoading] = useState(true)
  const [formLoading, setFormLoading] = useState(false)

  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [message, setMessage] = useState('')

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const [showForm, setShowForm] = useState(false)
  const [viewPayment, setViewPayment] = useState(null)
  const [form, setForm] = useState(emptyPaymentForm())

  // Load payments, schedules, and assessments.
  async function loadPayments() {
    setLoading(true)
    setError('')

    try {
      const [
        paymentResult,
        scheduleResult,
        assessmentResult,
      ] = await Promise.all([
        api.get('payments.php'),
        api.get('installment_schedules.php'),
        api.get('assessments.php?page=1&limit=100'),
      ])

      setPayments(paymentResult.data || [])
      setSchedules(scheduleResult.data || [])
      setAssessments(assessmentResult.data || [])
    } catch (err) {
      setError(err.message || 'Unable to load payment records.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPayments()
  }, [])

  // Map assessments by their ID.
  const assessmentMap = useMemo(() => {
    return new Map(
      assessments.map((assessment) => [
        Number(assessment.id),
        assessment,
      ])
    )
  }, [assessments])

  // Only posted payments count toward collected amounts.
  const postedPayments = useMemo(
    () => payments.filter(
      (payment) => payment.status === 'posted'
    ),
    [payments]
  )

  const totalCollected = postedPayments.reduce(
    (sum, payment) =>
      sum + Number(payment.amount_paid || 0),
    0
  )

  const totalPaidTransactions = postedPayments.length

  const totalVoided = payments.filter(
    (payment) => payment.status === 'voided'
  ).length

  // Calculate total posted payments for a schedule.
  function getPaidAmount(scheduleId) {
    return postedPayments
      .filter(
        (payment) =>
          Number(payment.schedule_id) === Number(scheduleId)
      )
      .reduce(
        (sum, payment) =>
          sum + Number(payment.amount_paid || 0),
        0
      )
  }

  // Calculate the remaining installment balance.
  function getRemainingBalance(schedule) {
    const paid = getPaidAmount(schedule.id)

    return Math.max(
      0,
      Number(schedule.amount_due || 0) - paid
    )
  }

  // Check whether one installment is fully paid.
  function isInstallmentFullyPaid(schedule) {
    if (!schedule || schedule.status !== 'active') {
      return false
    }

    return getRemainingBalance(schedule) <= 0.005
  }

  // Find an installment belonging to the same assessment.
  function findAssessmentSchedule(assessmentId, examPeriod) {
    return schedules.find(
      (schedule) =>
        Number(schedule.assessment_id) === Number(assessmentId) &&
        schedule.exam_period?.toLowerCase() === examPeriod &&
        schedule.status === 'active'
    )
  }

  // Determine whether a schedule is unlocked.
  // Each assessment has its own independent payment sequence.
  function isScheduleUnlocked(schedule) {
    const period = schedule.exam_period?.toLowerCase()

    if (period === 'prelim') {
      return true
    }

    if (period === 'midterm') {
      const prelim = findAssessmentSchedule(
        schedule.assessment_id,
        'prelim'
      )

      return isInstallmentFullyPaid(prelim)
    }

    if (period === 'final') {
      const prelim = findAssessmentSchedule(
        schedule.assessment_id,
        'prelim'
      )

      const midterm = findAssessmentSchedule(
        schedule.assessment_id,
        'midterm'
      )

      return (
        isInstallmentFullyPaid(prelim) &&
        isInstallmentFullyPaid(midterm)
      )
    }

    return false
  }

  // Explain why an installment is locked.
  function getScheduleLockReason(schedule) {
    const period = schedule.exam_period?.toLowerCase()

    if (period === 'midterm') {
      return 'Complete Prelim payment first'
    }

    if (period === 'final') {
      const prelim = findAssessmentSchedule(
        schedule.assessment_id,
        'prelim'
      )

      if (!isInstallmentFullyPaid(prelim)) {
        return 'Complete Prelim payment first'
      }

      return 'Complete Midterm payment first'
    }

    return 'Installment is unavailable'
  }

  const selectedSchedule = schedules.find(
    (schedule) =>
      Number(schedule.id) === Number(form.schedule_id)
  )

  const remainingBalance = selectedSchedule
    ? getRemainingBalance(selectedSchedule)
    : 0

  // Search and filter payment records.
  const filteredPayments = payments.filter((payment) => {
    const assessment = assessmentMap.get(
      Number(payment.assessment_id)
    )

    const searchText = [
      payment.receipt_number,
      payment.student_name,
      payment.student_number,
      payment.exam_period,
      payment.payment_method,
      assessment?.academic_year,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()

    const matchesSearch = searchText.includes(
      search.toLowerCase()
    )

    const matchesStatus =
      statusFilter === 'all' ||
      payment.status === statusFilter

    return matchesSearch && matchesStatus
  })

  // Open a new payment form.
  function openCreateForm() {
    setFormError('')
    setError('')
    setMessage('')

    const receiptNumber = generateReceiptNumber(payments)

    setForm(emptyPaymentForm(receiptNumber))
    setShowForm(true)
  }

  // Close and reset the payment form.
  function closeForm() {
    setShowForm(false)
    setForm(emptyPaymentForm())
    setFormError('')
  }

  // Save a new payment.
  async function handleSubmit(e) {
    e.preventDefault()

    setFormLoading(true)
    setFormError('')
    setError('')
    setMessage('')

    try {
      const amount = Number(form.amount_paid)

      if (!form.receipt_number.trim()) {
        throw new Error('Receipt number is required.')
      }

      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('Please enter a valid payment amount.')
      }

      if (!form.payment_date) {
        throw new Error('Payment date and time are required.')
      }

      if (!form.schedule_id) {
        throw new Error('Please select an installment schedule.')
      }

      if (!selectedSchedule) {
        throw new Error(
          'The selected installment schedule could not be found.'
        )
      }

      // Check the payment sequence before submission.
      if (!isScheduleUnlocked(selectedSchedule)) {
        throw new Error(
          `This installment is locked. ${getScheduleLockReason(selectedSchedule)}.`
        )
      }

      // Prevent overpayment.
      if (amount > remainingBalance) {
        throw new Error(
          `Payment cannot exceed the remaining balance of ${money(remainingBalance)}.`
        )
      }

      const payload = {
        receipt_number: form.receipt_number.trim(),
        amount_paid: amount,
        payment_method: form.payment_method,
        payment_date: toMySQLDateTime(form.payment_date),
        remarks: form.remarks.trim(),
      }

      await api.post('payments.php', {
        ...payload,
        assessment_id: Number(selectedSchedule.assessment_id),
        schedule_id: Number(selectedSchedule.id),
      })

      setMessage('Payment recorded successfully.')

      closeForm()
      await loadPayments()
    } catch (err) {
      setFormError(
        err.message || 'Unable to save payment.'
      )
    } finally {
      setFormLoading(false)
    }
  }

  return (
    <>
      <header className="dashboard-header">
        <div>
          <h1>Payments</h1>
          <p>Record and view student installment payments.</p>
        </div>

        <button
          className="primary-button"
          onClick={openCreateForm}
        >
          + Record Payment
        </button>
      </header>

      {message && (
        <p className="success-message">{message}</p>
      )}

      {error && (
        <p className="error">{error}</p>
      )}

      <section className="stats-grid">
        <article className="stat-card">
          <span>Total Collected</span>
          <h2>{money(totalCollected)}</h2>
          <p>Posted payments only</p>
        </article>

        <article className="stat-card">
          <span>Posted Transactions</span>
          <h2>{totalPaidTransactions}</h2>
          <p>Successfully recorded payments</p>
        </article>

        <article className="stat-card">
          <span>Voided Payments</span>
          <h2>{totalVoided}</h2>
          <p>Voided transactions</p>
        </article>
      </section>

      <section className="dashboard-panel">
        <div className="assessment-toolbar">
          <input
            type="search"
            placeholder="Search receipt, student, or exam period..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Payments</option>
            <option value="posted">Posted</option>
            <option value="voided">Voided</option>
          </select>

          <button
            className="secondary-button"
            onClick={() => {
              setSearch('')
              setStatusFilter('all')
            }}
          >
            Clear
          </button>
        </div>

        {loading ? (
          <p className="loading-message">
            Loading payment records...
          </p>
        ) : filteredPayments.length === 0 ? (
          <p className="empty-message">
            No payment records found.
          </p>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Receipt No.</th>
                  <th>Student</th>
                  <th>Exam Period</th>
                  <th>Amount Paid</th>
                  <th>Method</th>
                  <th>Payment Date</th>
                  <th>Received By</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredPayments.map((payment) => (
                  <tr key={payment.id}>
                    <td>{payment.receipt_number}</td>

                    <td>
                      {payment.student_name || '—'}
                    </td>

                    <td>
                      {payment.exam_period
                        ? payment.exam_period.charAt(0).toUpperCase() +
                          payment.exam_period.slice(1)
                        : '—'}
                    </td>

                    <td>{money(payment.amount_paid)}</td>

                    <td>
                      {String(payment.payment_method || '')
                        .replaceAll('_', ' ')
                        .toUpperCase()}
                    </td>

                    <td>{formatDate(payment.payment_date)}</td>

                    <td>{payment.received_by_name || '—'}</td>

                    <td>
                      <span
                        className={`status-label ${payment.status}`}
                      >
                        {payment.status}
                      </span>
                    </td>

                    <td>
                      <button
                        className="edit-button"
                        onClick={() => setViewPayment(payment)}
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

      {/* Payment details (read only) */}
      {viewPayment && (
        <div className="modal-overlay">
          <section className="assessment-modal">
            <div className="panel-heading">
              <div>
                <h2>Payment Details</h2>
                <p>{viewPayment.receipt_number}</p>
              </div>

              <button
                className="close-button"
                type="button"
                onClick={() => setViewPayment(null)}
              >
                ×
              </button>
            </div>

            <p><strong>Student:</strong> {viewPayment.student_name || '—'}</p>
            <p>
              <strong>School Year:</strong>{' '}
              {assessmentMap.get(Number(viewPayment.assessment_id))
                ?.academic_year || '—'}
            </p>
            <p><strong>Exam Period:</strong> {viewPayment.exam_period || '—'}</p>
            <p><strong>Amount Paid:</strong> {money(viewPayment.amount_paid)}</p>
            <p>
              <strong>Method:</strong>{' '}
              {String(viewPayment.payment_method || '')
                .replaceAll('_', ' ')
                .toUpperCase()}
            </p>
            <p><strong>Payment Date:</strong> {formatDate(viewPayment.payment_date)}</p>
            <p><strong>Received By:</strong> {viewPayment.received_by_name || '—'}</p>
            <p><strong>Status:</strong> {viewPayment.status}</p>
            <p><strong>Remarks:</strong> {viewPayment.remarks || '—'}</p>
          </section>
        </div>
      )}

      {/* Payment Modal */}
      {showForm && (
        <div className="modal-overlay">
          <section className="assessment-modal">
            <div className="panel-heading">
              <div>
                <h2>
                  Record Payment
                </h2>

                <p>
                  Enter the student's installment payment details.
                </p>
              </div>

              <button
                className="close-button"
                type="button"
                onClick={closeForm}
              >
                ×
              </button>
            </div>

            <form
              className="assessment-form"
              onSubmit={handleSubmit}
            >
              {formError && (
                <div
                  className="modal-error"
                  role="alert"
                >
                  {formError}
                </div>
              )}

              <label>Installment Schedule</label>

              <select
                value={form.schedule_id}
                onChange={(e) => {
                  setForm({
                    ...form,
                    schedule_id: e.target.value,
                  })
                  setFormError('')
                }}
                required
              >
                <option value="">Select a schedule</option>

                {schedules
                  .filter((schedule) => {
                    const assessment = assessmentMap.get(
                      Number(schedule.assessment_id)
                    )

                    return (
                      schedule.status === 'active' &&
                      assessment?.status === 'active' &&
                      getRemainingBalance(schedule) > 0
                    )
                  })
                  .map((schedule) => {
                    const assessment = assessmentMap.get(
                      Number(schedule.assessment_id)
                    )

                    const unlocked = isScheduleUnlocked(schedule)

                    const lockReason = unlocked
                      ? ''
                      : getScheduleLockReason(schedule)

                    return (
                      <option
                        key={schedule.id}
                        value={schedule.id}
                        disabled={!unlocked}
                      >
                        {assessment?.student_name || 'Student'} -{' '}
                        SY {assessment?.academic_year || 'N/A'} -{' '}
                        {schedule.exam_period.toUpperCase()} -{' '}
                        Remaining: {money(getRemainingBalance(schedule))}
                        {!unlocked ? ` (LOCKED: ${lockReason})` : ''}
                      </option>
                    )
                  })}
              </select>

              <p className="form-hint">
                Midterm requires full Prelim payment. Final requires
                full Prelim and Midterm payments.
              </p>

              {selectedSchedule && (
                <div className="payment-balance">
                  <p>
                    <strong>Student:</strong>{' '}
                    {assessmentMap.get(
                      Number(selectedSchedule.assessment_id)
                    )?.student_name || '—'}
                  </p>

                  <p>
                    <strong>School Year:</strong>{' '}
                    {assessmentMap.get(
                      Number(selectedSchedule.assessment_id)
                    )?.academic_year || '—'}
                  </p>

                  <p>
                    <strong>Installment Amount:</strong>{' '}
                    {money(selectedSchedule.amount_due)}
                  </p>

                  <p>
                    <strong>Previously Paid:</strong>{' '}
                    {money(getPaidAmount(selectedSchedule.id))}
                  </p>

                  <p>
                    <strong>Remaining Balance:</strong>{' '}
                    {money(remainingBalance)}
                  </p>
                </div>
              )}

              <label>Receipt Number</label>

              <input
                type="text"
                value={form.receipt_number}
                readOnly
                className="readonly-input"
              />

              <p className="form-hint">
                Receipt number is generated automatically.
              </p>

              <label>Amount Paid (PHP)</label>

              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="Enter amount paid"
                value={form.amount_paid}
                onChange={(e) => {
                  setForm({
                    ...form,
                    amount_paid: e.target.value,
                  })
                  setFormError('')
                }}
                required
              />

              {selectedSchedule && (
                <p className="form-hint">
                  Maximum payment allowed: {money(remainingBalance)}
                </p>
              )}

              <label>Payment Method</label>

              <select
                value={form.payment_method}
                onChange={(e) =>
                  setForm({
                    ...form,
                    payment_method: e.target.value,
                  })
                }
                required
              >
                <option value="cash">Cash</option>
                <option value="gcash">GCash</option>
                <option value="bank_transfer">Bank Transfer</option>
              </select>

              <label>Payment Date and Time</label>

              <input
                type="datetime-local"
                value={form.payment_date}
                readOnly
                className="readonly-input"
                required
              />

              <p className="form-hint">
                Date and time are set automatically.
              </p>

              <label>Remarks (Optional)</label>

              <textarea
                rows="3"
                placeholder="Enter additional remarks"
                value={form.remarks}
                onChange={(e) =>
                  setForm({
                    ...form,
                    remarks: e.target.value,
                  })
                }
              />

              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={closeForm}
                  disabled={formLoading}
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
                    : 'Record Payment'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
