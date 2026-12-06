import { useState } from 'react'

const PAGE_SIZE = 20
const periodOrder = ['prelim', 'midterm', 'final']

const money = (amount) =>
  new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
  }).format(Number(amount || 0))

// Turns MySQL dates such as "2026-12-04 16:00:00" into readable text.
function formatDate(value, withTime = false) {
  if (!value) return '—'

  const text = String(value)
  const date = new Date(
    text.length === 10 ? `${text}T00:00:00` : text.replace(' ', 'T')
  )

  if (Number.isNaN(date.getTime())) return text

  return withTime
    ? date.toLocaleString('en-PH')
    : date.toLocaleDateString('en-PH')
}

const words = (value) => {
  const text = String(value || '—').replaceAll('_', ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// The Installment Schedules table: sorting, filtering, pages and details.
export default function ScheduleList({ schedules, assessments, payments, onEdit }) {
  const [search, setSearch] = useState('')
  const [period, setPeriod] = useState('all')
  const [paymentStatus, setPaymentStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [viewing, setViewing] = useState(null)

  // Attach the assessment (student information) to each schedule.
  const rows = schedules.map((schedule) => ({
    schedule,
    assessment: assessments.find(
      (item) => Number(item.id) === Number(schedule.assessment_id)
    ),
  }))

  // Ascending: student, academic year, semester, then exam period.
  const sortKey = ({ schedule, assessment }) =>
    [
      assessment?.student_name || '',
      assessment?.academic_year || '',
      assessment?.semester || '',
      String(schedule.assessment_id).padStart(10, '0'),
      periodOrder.indexOf(schedule.exam_period),
    ].join('|')

  const filtered = rows
    .filter(({ schedule, assessment }) => {
      const text = [
        assessment?.student_name,
        assessment?.student_number,
        assessment?.academic_year,
      ]
        .join(' ')
        .toLowerCase()

      return (
        text.includes(search.trim().toLowerCase()) &&
        (period === 'all' || schedule.exam_period === period) &&
        (paymentStatus === 'all' || schedule.payment_status === paymentStatus)
      )
    })
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)))

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const visible = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  )

  // Changing a filter always goes back to the first page.
  const changeFilter = (setter) => (e) => {
    setter(e.target.value)
    setPage(1)
  }

  function clearFilters() {
    setSearch('')
    setPeriod('all')
    setPaymentStatus('all')
    setPage(1)
  }

  const viewedPayments = viewing
    ? payments.filter(
        (item) => Number(item.schedule_id) === Number(viewing.schedule.id)
      )
    : []

  const paid = viewedPayments
    .filter((item) => item.status === 'posted')
    .reduce((sum, item) => sum + Number(item.amount_paid || 0), 0)

  const details = viewing
    ? [
        ['Student', viewing.assessment?.student_name || '—'],
        ['Student Number', viewing.assessment?.student_number || '—'],
        ['Academic Year', viewing.assessment?.academic_year || '—'],
        ['Semester', words(viewing.assessment?.semester)],
        ['Total Assessment Fees', money(viewing.assessment?.total_fees)],
        ['Exam Period', words(viewing.schedule.exam_period)],
        ['Amount Due', money(viewing.schedule.amount_due)],
        ['Amount Paid', money(paid)],
        [
          'Remaining Balance',
          money(Math.max(0, Number(viewing.schedule.amount_due) - paid)),
        ],
        ['Due Date', formatDate(viewing.schedule.due_date)],
        ['Payment Status', words(viewing.schedule.payment_status)],
        ['Schedule Status', words(viewing.schedule.status)],
        ['Date Created', formatDate(viewing.schedule.created_at, true)],
        ['Last Updated', formatDate(viewing.schedule.updated_at, true)],
      ]
    : []

  return (
    <>
      <div className="assessment-toolbar">
        <input
          type="search"
          placeholder="Search student, number, or academic year..."
          value={search}
          onChange={changeFilter(setSearch)}
        />

        <select
          aria-label="Exam period"
          value={period}
          onChange={changeFilter(setPeriod)}
        >
          <option value="all">All Exam Periods</option>
          <option value="prelim">Prelim</option>
          <option value="midterm">Midterm</option>
          <option value="final">Final</option>
        </select>

        <select
          aria-label="Payment status"
          value={paymentStatus}
          onChange={changeFilter(setPaymentStatus)}
        >
          <option value="all">All Payment Statuses</option>
          <option value="unpaid">Unpaid</option>
          <option value="partial">Partial</option>
          <option value="paid">Paid</option>
          <option value="overdue">Overdue</option>
          <option value="cancelled">Cancelled</option>
        </select>

        <button className="secondary-button" onClick={clearFilters}>
          Clear
        </button>
      </div>

      {filtered.length === 0 ? (
        <p className="empty-message">No installment schedules found.</p>
      ) : (
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Student Number</th>
                <th>Academic Year</th>
                <th>Exam Period</th>
                <th>Amount Due</th>
                <th>Due Date</th>
                <th>Payment Status</th>
                <th>Schedule Status</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {visible.map(({ schedule, assessment }) => (
                <tr key={schedule.id}>
                  <td>
                    {assessment?.student_name ||
                      `Student ID ${schedule.student_id}`}
                  </td>
                  <td>{assessment?.student_number || '—'}</td>
                  <td>{assessment?.academic_year || '—'}</td>
                  <td>{words(schedule.exam_period)}</td>
                  <td>{money(schedule.amount_due)}</td>
                  <td>{formatDate(schedule.due_date)}</td>
                  <td>
                    <span className={`status-label ${schedule.payment_status}`}>
                      {schedule.payment_status}
                    </span>
                  </td>
                  <td>
                    <span className={`status-label ${schedule.status}`}>
                      {schedule.status}
                    </span>
                  </td>
                  <td>
                    <div className="action-buttons">
                      <button
                        className="secondary-button"
                        onClick={() => setViewing({ schedule, assessment })}
                      >
                        View Details
                      </button>

                      {schedule.status === 'active' && (
                        <button
                          className="edit-button"
                          onClick={() => onEdit(schedule)}
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Page buttons appear only when there are more than 20 records. */}
      {filtered.length > PAGE_SIZE && (
        <div className="modal-actions">
          <button
            className="secondary-button"
            disabled={currentPage === 1}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous
          </button>

          <span className="overview-count">
            Page {currentPage} of {totalPages} ({filtered.length} records)
          </span>

          <button
            className="secondary-button"
            disabled={currentPage === totalPages}
            onClick={() => setPage(currentPage + 1)}
          >
            Next
          </button>
        </div>
      )}

      {viewing && (
        <div className="modal-overlay">
          <section className="assessment-modal">
            <div className="panel-heading">
              <h2>Schedule Details</h2>

              <button
                className="close-button"
                type="button"
                onClick={() => setViewing(null)}
              >
                ×
              </button>
            </div>

            {details.map(([label, value]) => (
              <p key={label}>
                <strong>{label}:</strong> {value}
              </p>
            ))}

            <h3>Payments for this term</h3>

            {viewedPayments.length === 0 ? (
              <p className="empty-message">No payment records.</p>
            ) : (
              <div className="table-wrapper">
                <table>
                  <thead>
                    <tr>
                      <th>Receipt No.</th>
                      <th>Date</th>
                      <th>Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewedPayments.map((item) => (
                      <tr key={item.id}>
                        <td>{item.receipt_number}</td>
                        <td>{formatDate(item.payment_date, true)}</td>
                        <td>{money(item.amount_paid)}</td>
                        <td>{item.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  )
}
