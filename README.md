# My system: HulogMatrikula: Tuition Installments

**Developer:** Shaira Olingay (BSIT-3C)

### The problem 

Many students of TCC pay their tuition fees through installments. Before examinations, students often have to wait in long lines at the cashier to check if they have paid enough to receive an exam permit. This makes it difficult for students to know their current balance and permit status without asking the cashier. HulogMatrikula will provide students with an accessible way to view their assessments, payments, remaining balance, and exam permit status.

### Roles

| Role | Permissions |
|---|---|
| Cashier | Manage student assessments, create and update installment schedules, and record, view, update, or delete payment records. |
| Student | View only their own assessment, installment schedule, payment history, remaining balance, and exam permit status. Students cannot record or modify payments. |

### Resources (my database tables)

| Resource | Fields |
|---|---|
| Assessments | `id`, `student_id`, `term`, `total_fees`, `created_at`, `updated_at` |
| Installment Schedules | `id`, `assessment_id`, `exam_period`, `amount_due`, `due_date`, `created_at`, `updated_at` |
| Payments | `id`, `assessment_id`, `amount_paid`, `payment_date`, `reference_number`, `created_at`, `updated_at` |

### Key feature

HulogMatrikula calculates each student's remaining balance and automatically determines whether the student can receive an exam permit based on the installments due for that examination period. The PHP API must verify payment records and installment requirements on the server before issuing or confirming a permit, because frontend checks alone can be bypassed.

### Rules (who can do what)

1. Only authenticated cashiers can create, update, or delete assessments, installment schedules, and payment records.
2. Students can view only their own assessment details, installment schedules, payment history, remaining balance, and permit status.
3. Students cannot create, update, or delete payment records or mark installments as paid.
4. An exam permit is issued only when all installments due up to the corresponding examination period have been fully paid.
5. The remaining balance must be calculated using the student's total assessed fees minus valid recorded payments.
6. All PHP endpoints must verify the user's authentication and role on the server. Database queries must use prepared statements.
