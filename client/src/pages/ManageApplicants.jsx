import { useCallback, useEffect, useRef, useState } from "react";
import AcademicRecordDialog from "../components/AcademicRecordDialog";
import ApplicationProgress from "../components/ApplicationProgress";
import api, { getApplicationArchiveUrl } from "../api";
import { showAlert } from "../dialogStore";
import { SYNC_CHANNELS, broadcastChange, useLiveSync } from "../liveSync";
import { useSettings } from "../useSettings";
import {
  buttonDangerStyle,
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  eyebrowStyle,
  glassStrongStyle,
  inputStyle,
  mutedTextStyle,
  pageHeaderStyle,
  pageStyle,
  shellStyle,
  statusPillStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
  titleStyle,
} from "../sharedStyles";

const formatDate = (date) => {
  if (!date) return "Not available";
  return new Date(date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const formatTimestamp = (date) => {
  if (!date) return "Not available";
  return new Date(date).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const escapeSpreadsheetText = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const spreadsheetCell = (value, type = "String") =>
  `<Cell><Data ss:Type="${type}">${escapeSpreadsheetText(value)}</Data></Cell>`;

const spreadsheetRow = (values, header = false) => {
  const styleAttribute = header ? ' ss:StyleID="Header"' : "";

  return `<Row${styleAttribute}>${values
    .map((value) =>
      typeof value === "number" && Number.isFinite(value)
        ? spreadsheetCell(value, "Number")
        : spreadsheetCell(value)
    )
    .join("")}</Row>`;
};

const formatStatusLabel = (status) => {
  if (status === "Rejected") return "Disapproved";
  if (status === "Pending Review") return "Pending";
  return status || "Unknown";
};

const formatFileSize = (bytes) => {
  const size = Number(bytes);

  if (!Number.isFinite(size) || size <= 0) {
    return "Size not available";
  }

  const units = ["B", "KB", "MB", "GB"];
  let normalizedSize = size;
  let unitIndex = 0;

  while (normalizedSize >= 1024 && unitIndex < units.length - 1) {
    normalizedSize /= 1024;
    unitIndex += 1;
  }

  const precision = normalizedSize >= 10 || unitIndex === 0 ? 0 : 1;
  return `${normalizedSize.toFixed(precision)} ${units[unitIndex]}`;
};

const getApplicationFiles = (application) => {
  if (Array.isArray(application.uploaded_files) && application.uploaded_files.length > 0) {
    return application.uploaded_files;
  }

  if (application.uploaded_file_path) {
    return [
      {
        name: application.uploaded_file_name,
        path: application.uploaded_file_path,
        type: application.uploaded_file_type,
        size: application.uploaded_file_size,
      },
    ];
  }

  return [];
};

const getFolderSize = (application) =>
  getApplicationFiles(application).reduce(
    (total, file) => total + (Number(file.size) || 0),
    0
  );

// Built on click rather than as a plain href: the archive endpoint checks
// permission, and a download link cannot send an Authorization header, so the
// server issues a short-lived token scoped to this one application first.
const downloadRequirementsFolder = async (application) => {
  try {
    const url = await getApplicationArchiveUrl(application.id);
    window.location.assign(url);
  } catch (error) {
    console.log("Folder download error:", error);
    showAlert({
      eyebrow: "Requirements archive",
      title: "Unable to download folder",
      message: "Unable to download that folder right now. Please try again.",
      tone: "danger",
    });
  }
};

const EmailIcon = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    width="16"
    height="16"
    style={iconStyle}
  >
    <path
      d="M4 6.5h16v11H4v-11Z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path d="m4.75 7.25 7.25 6 7.25-6" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

// The term an application covers, or a nudge to record one - an
// application with no term drops out of every per-semester chart.
const formatTermLabel = (application) => {
  const term = [application.semester, application.academic_year].filter(Boolean).join(" ");
  return term || "Term not recorded";
};

const PAGE_SIZE = 25;

// A renewal is someone already holding the scholarship, so the office calls
// them an old scholar; everyone else is applying for the first time.
const isOldScholar = (application) =>
  String(application.application_type || "").toLowerCase() === "renewal";

const ManageApplicants = () => {
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [editingRecord, setEditingRecord] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState(null);
  // Search, filter and paging all happen in the database now. The endpoint used
  // to return every row at once, which grew unbounded as applications came in.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [scholarTypeFilter, setScholarTypeFilter] = useState("");
  // "" is every scholarship; otherwise the id of the one list being viewed.
  const [scholarshipFilter, setScholarshipFilter] = useState("");
  const [scholarships, setScholarships] = useState([]);
  const [page, setPage] = useState(1);
  // Counted by the server over the whole filtered set. Counting them here
  // would only ever see the page in hand, which read as "16 disapproved"
  // beside a total of 160.
  const [totals, setTotals] = useState({
    total: 0,
    totalPages: 1,
    pending: 0,
    rejected: 0,
    newScholars: 0,
    oldScholars: 0,
  });
  const [settings] = useSettings();
  // Every request takes a number and only the newest one may write the list,
  // so a slow page-2 response cannot land on top of page 3, and a poll that
  // left before a decision cannot bring the old status back afterwards.
  const requestRef = useRef(0);
  const noticeTimerRef = useRef(null);

  const showNotice = (type, message) => {
    window.clearTimeout(noticeTimerRef.current);
    setNotice({ type, message });
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 3000);
  };

  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);

  // State is only touched from the promise callbacks, never synchronously in
  // the effect body, so a render is not triggered during the effect itself.
  // A silent sync keeps whatever notice is showing; a failed background poll
  // is not worth replacing "Application approved successfully" with.
  const loadApplications = useCallback(
    ({ silent = false } = {}) => {
      const requestId = requestRef.current + 1;
      requestRef.current = requestId;

      return api
        .get("/applications", {
          params: {
            search,
            status: statusFilter,
            scholarType: scholarTypeFilter,
            scholarshipId: scholarshipFilter,
            page,
            pageSize: PAGE_SIZE,
          },
        })
        .then((response) => {
          if (requestId !== requestRef.current) return;

          setApplications(response.data.applications || []);
          setTotals({
            total: response.data.total || 0,
            totalPages: response.data.totalPages || 1,
            pending: response.data.statusCounts?.pending || 0,
            rejected: response.data.statusCounts?.rejected || 0,
            newScholars: response.data.statusCounts?.newScholars || 0,
            oldScholars: response.data.statusCounts?.oldScholars || 0,
          });
        })
        .catch((error) => {
          console.log("Applications load error:", error);
          if (requestId === requestRef.current && !silent) {
            setNotice({ type: "error", message: "Failed to load applications" });
          }
        })
        .finally(() => {
          if (requestId === requestRef.current) setLoading(false);
        });
    },
    [search, statusFilter, scholarTypeFilter, scholarshipFilter, page]
  );

  // The tabs only need names, so a failure leaves the "All" list working.
  useEffect(() => {
    api
      .get("/scholarships")
      .then((response) => setScholarships(Array.isArray(response.data) ? response.data : []))
      .catch((error) => console.log("Scholarship tabs load error:", error));
  }, []);

  useEffect(() => {
    loadApplications();

    return () => {
      requestRef.current += 1;
    };
  }, [loadApplications]);

  // New submissions and withdrawals arrive on their own: on the tick while the
  // tab is visible, on focus, and immediately from another tab of this browser.
  useLiveSync(loadApplications, {
    channels: [SYNC_CHANNELS.applications],
    enabled: settings.autoRefresh,
  });

  // Debounced so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);

    return () => clearTimeout(timer);
  }, [searchInput]);

  const updateStatus = async (id, status) => {
    try {
      await api.put(`/applications/${id}/status`, {
        status,
        remarks:
          status === "Approved"
            ? "Congratulations! Your application was approved."
            : "Your application was rejected by the scholarship office.",
      });

      showNotice("success", `Application ${status.toLowerCase()} successfully`);
      broadcastChange(SYNC_CHANNELS.applications);
      loadApplications();
    } catch (error) {
      console.log("Application status update error:", error);
      // The server refuses an approval when the scholarship has no slots
      // left, and says which scholarship and what to do about it. Replacing
      // that with a generic failure left the coordinator with no way to tell
      // a full scholarship from a broken connection.
      showNotice(
        "error",
        error.response?.data?.message || "Failed to update application status"
      );
    }
  };

  // The review steps before a decision. Approve and Reject stay the last
  // step, so these only appear while the application is still pending.
  const updateStage = async (id, stage) => {
    try {
      const response = await api.put(`/applications/${id}/stage`, { stage });

      showNotice("success", response.data.message);
      broadcastChange(SYNC_CHANNELS.applications);
      loadApplications();
    } catch (error) {
      console.log("Application stage update error:", error);
      showNotice(
        "error",
        error.response?.data?.message || "Failed to update the review stage"
      );
    }
  };

  const requestDeleteApplication = (application) => {
    setPendingDelete(application);
  };

  const closeDeleteDialog = () => {
    if (deleting) {
      return;
    }

    setPendingDelete(null);
  };

  const confirmDeleteApplication = async () => {
    if (!pendingDelete) {
      return;
    }

    setDeleting(true);

    try {
      await api.delete(`/applications/${pendingDelete.id}`);
      showNotice("success", "Application entry deleted successfully");
      setPendingDelete(null);
      broadcastChange(SYNC_CHANNELS.applications);
      loadApplications();
    } catch (error) {
      console.log("Application delete error:", error);
      showNotice(
        "error",
        error.response?.data?.message || "Failed to delete application entry"
      );
    } finally {
      setDeleting(false);
    }
  };

  const getApplicantExportData = () => {
    const headers = [
      "Application ID",
      "Student Name",
      "School ID Number",
      "Email",
      "Course and Year",
      "Contact Number",
      "Scholarship ID",
      "Scholarship Title",
      "Scholar Type",
      "Status",
      "Remarks",
      "Attachment Name",
      "Attachment Type",
      "Submitted At",
    ];

    const rows = applications.map((application) => {
      const uploadedFiles = getApplicationFiles(application);

      return [
        application.id,
        application.student_name,
        application.school_id_number,
        application.email,
        application.course_year,
        application.contact_number,
        application.scholarship_code || application.scholarship_id || "",
        application.scholarship_title,
        isOldScholar(application) ? "Old Scholar" : "New Scholar",
        formatStatusLabel(application.status),
        application.remarks,
        uploadedFiles.map((file) => file.name).join("; "),
        uploadedFiles.map((file) => file.type || "File uploaded").join("; "),
        formatTimestamp(application.created_at),
      ];
    });

    return { headers, rows };
  };

  const downloadFile = (content, type, filename) => {
    const blob = new Blob([content], { type });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const downloadApplicantSpreadsheet = () => {
    if (applications.length === 0) {
      showNotice("error", "No applicant information to download");
      return;
    }

    const { headers, rows } = getApplicantExportData();
    const spreadsheet = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Header">
      <Font ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#D97706" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  <Worksheet ss:Name="Applicant List">
    <Table>
      <Column ss:Width="90"/>
      <Column ss:Width="160"/>
      <Column ss:Width="130"/>
      <Column ss:Width="190"/>
      <Column ss:Width="150"/>
      <Column ss:Width="130"/>
      <Column ss:Width="110"/>
      <Column ss:Width="190"/>
      <Column ss:Width="100"/>
      <Column ss:Width="220"/>
      <Column ss:Width="220"/>
      <Column ss:Width="180"/>
      <Column ss:Width="150"/>
      ${spreadsheetRow(headers, true)}
      ${rows.map((row) => spreadsheetRow(row)).join("")}
    </Table>
    <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
      <FreezePanes/>
      <FrozenNoSplit/>
      <SplitHorizontal>1</SplitHorizontal>
      <TopRowBottomPane>1</TopRowBottomPane>
      <ActivePane>2</ActivePane>
    </WorksheetOptions>
  </Worksheet>
</Workbook>`;
    const generatedAt = new Date().toISOString().slice(0, 10);

    downloadFile(
      spreadsheet,
      "application/vnd.ms-excel;charset=utf-8;",
      `scholar-applicants-${generatedAt}.xls`
    );
    showNotice("success", "Applicant XLS spreadsheet downloaded");
  };

  return (
    <div style={pageStyle}>
      <main style={shellStyle}>
        <header style={pageHeaderStyle}>
          <span style={eyebrowStyle}>Applicant Review</span>
          <h1 style={titleStyle}>Manage Applicants</h1>
          <p style={mutedTextStyle}>
            Review student applications and update approval status.
          </p>
        </header>

        {notice && (
          <div
            style={{
              ...noticeStyle,
              ...(notice.type === "error" ? errorNoticeStyle : successNoticeStyle),
            }}
          >
            {notice.message}
          </div>
        )}

        <nav style={scholarshipTabsStyle} aria-label="Scholarship lists">
          {[{ id: "", title: "All scholarships" }, ...scholarships].map((scholarship) => {
            const active = String(scholarship.id) === String(scholarshipFilter);

            return (
              <button
                key={scholarship.id || "all"}
                type="button"
                aria-pressed={active}
                style={getScholarshipTabStyle(active)}
                onClick={() => {
                  setScholarshipFilter(String(scholarship.id));
                  setPage(1);
                }}
              >
                {scholarship.scholarship_code || scholarship.title}
              </button>
            );
          })}
        </nav>

        <section style={summaryRowStyle}>
          <div style={summaryCardsStyle}>
            <div style={summaryCardStyle}>
              <span style={eyebrowStyle}>Total</span>
              <strong style={summaryNumberStyle}>{totals.total}</strong>
              <p style={mutedTextStyle}>Applications</p>
            </div>
            <div style={summaryCardStyle}>
              <span style={eyebrowStyle}>Pending</span>
              <strong style={summaryNumberStyle}>{totals.pending}</strong>
              <p style={mutedTextStyle}>Waiting review</p>
            </div>
            <div style={summaryCardStyle}>
              <span style={eyebrowStyle}>Disapproved</span>
              <strong style={summaryNumberStyle}>{totals.rejected}</strong>
              <p style={mutedTextStyle}>Rejected applications</p>
            </div>
            <div style={summaryCardStyle}>
              <span style={eyebrowStyle}>New scholars</span>
              <strong style={summaryNumberStyle}>{totals.newScholars}</strong>
              <p style={mutedTextStyle}>First-time applicants</p>
            </div>
            <div style={summaryCardStyle}>
              <span style={eyebrowStyle}>Old scholars</span>
              <strong style={summaryNumberStyle}>{totals.oldScholars}</strong>
              <p style={mutedTextStyle}>Renewing applicants</p>
            </div>
          </div>
          <div style={summaryActionsStyle}>
            <button
              type="button"
              style={buttonPrimaryStyle}
              onClick={downloadApplicantSpreadsheet}
              disabled={loading || applications.length === 0}
            >
              Export Applicant List
            </button>
            <button type="button" style={buttonSecondaryStyle} onClick={() => loadApplications()}>
              Refresh
            </button>
          </div>
        </section>

        <section style={filterBarStyle}>
          <input
            type="search"
            style={searchInputStyle}
            placeholder="Search by name, email, school ID or scholarship"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />

          <select
            style={filterSelectStyle}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            <option value="Pending Review">Pending</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Disapproved</option>
          </select>

          <select
            style={filterSelectStyle}
            value={scholarTypeFilter}
            onChange={(e) => {
              setScholarTypeFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">New and old scholars</option>
            <option value="New">New scholars</option>
            <option value="Old">Old scholars</option>
          </select>
        </section>

        {loading ? (
          <div style={emptyStateStyle}>Loading applications...</div>
        ) : applications.length === 0 ? (
          <div style={emptyStateStyle}>
            {search || statusFilter || scholarTypeFilter
              ? "No applications match that search."
              : "No student applications yet."}
          </div>
        ) : (
          <div style={tableWrapStyle}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Student</th>
                  <th style={thStyle}>Scholarship</th>
                  <th style={thStyle}>Scholar</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>Academic record</th>
                  <th style={thStyle}>Remarks</th>
                  <th style={thStyle}>Attachment</th>
                  <th style={thStyle}>Notify Email</th>
                  <th style={thStyle}>Submitted</th>
                  <th style={thStyle}>Action</th>
                </tr>
              </thead>

              <tbody>
                {applications.map((application) => (
                  <tr key={application.id}>
                    <td style={attachmentCellStyle}>
                      <strong>{application.student_name}</strong>
                      <p style={tableSubtextStyle}>{application.email}</p>
                      <p style={tableSubtextStyle}>
                        School ID: {application.school_id_number || "Not available"}
                      </p>
                    </td>
                    <td style={tdStyle}>{application.scholarship_title}</td>
                    <td style={tdStyle}>
                      <span style={getScholarTypeStyle(isOldScholar(application))}>
                        {isOldScholar(application) ? "Old Scholar" : "New Scholar"}
                      </span>
                    </td>
                    <td style={tdStyle}>
                      <span style={getApplicantStatusStyle(application.status)}>
                        {formatStatusLabel(application.status)}
                      </span>
                      <div style={progressCellStyle}>
                        <ApplicationProgress application={application} compact />
                      </div>
                    </td>
                    <td style={tdStyle}>
                      <p style={tableSubtextStyle}>{formatTermLabel(application)}</p>
                      <p style={tableSubtextStyle}>
                        {application.application_type || "New"}
                        {application.gpa != null ? ` · GPA ${Number(application.gpa).toFixed(2)}` : ""}
                        {application.award_amount != null
                          ? ` · ₱${Number(application.award_amount).toLocaleString("en-US")}`
                          : ""}
                      </p>
                      <button
                        type="button"
                        style={downloadLinkStyle}
                        onClick={() => setEditingRecord(application)}
                      >
                        Edit record
                      </button>
                    </td>
                    <td style={tdStyle}>
                      <p style={tableSubtextStyle}>{application.remarks || "No remarks yet."}</p>
                    </td>
                    <td style={tdStyle}>
                      {getApplicationFiles(application).length > 0 ? (
                        <div style={attachmentStackStyle}>
                          <div style={folderItemStyle}>
                            <strong style={folderTitleStyle}>
                              {application.student_name || "Student"} Requirements Folder
                            </strong>
                            <p style={tableSubtextStyle}>
                              {getApplicationFiles(application).length} uploaded file
                              {getApplicationFiles(application).length === 1 ? "" : "s"}
                              {" · "}
                              {formatFileSize(getFolderSize(application))}
                            </p>
                            <button
                              type="button"
                              onClick={() => downloadRequirementsFolder(application)}
                              style={downloadLinkStyle}
                            >
                              Download Folder
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p style={tableSubtextStyle}>No file uploaded.</p>
                      )}
                    </td>
                    <td style={tdStyle}>
                      <a
                        href={`mailto:${application.email}?subject=${encodeURIComponent(
                          `Scholarship Application #SCH-${String(application.id).padStart(4, "0")}`
                        )}`}
                        style={emailButtonStyle}
                      >
                        <EmailIcon />
                        <span>Notify</span>
                      </a>
                    </td>
                    <td style={tdStyle}>{formatDate(application.created_at)}</td>
                    <td style={tdStyle}>
                      <div style={actionsStyle}>
                        {application.status === "Pending Review" &&
                          (application.review_stage || "Submitted") === "Submitted" && (
                            <button
                              type="button"
                              style={stageBtnStyle}
                              onClick={() => updateStage(application.id, "Checking")}
                            >
                              Start Checking
                            </button>
                          )}
                        {application.status === "Pending Review" &&
                          application.review_stage === "Checking" && (
                            <button
                              type="button"
                              style={stageBtnStyle}
                              onClick={() => updateStage(application.id, "Evaluation")}
                            >
                              Move to Evaluation
                            </button>
                          )}
                        <button
                          style={approveBtnStyle}
                          onClick={() => updateStatus(application.id, "Approved")}
                        >
                          Approve
                        </button>
                        <button
                          style={rejectBtnStyle}
                          onClick={() => updateStatus(application.id, "Rejected")}
                        >
                          Reject
                        </button>
                        <button
                          style={deleteBtnStyle}
                          onClick={() => requestDeleteApplication(application)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && totals.totalPages > 1 && (
          <nav style={paginationStyle} aria-label="Applications pages">
            <button
              type="button"
              style={pageButtonStyle}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1}
            >
              Previous
            </button>

            <span style={pageStatusStyle}>
              Page {page} of {totals.totalPages} &middot; {totals.total} applications
            </span>

            <button
              type="button"
              style={pageButtonStyle}
              onClick={() =>
                setPage((current) => Math.min(totals.totalPages, current + 1))
              }
              disabled={page >= totals.totalPages}
            >
              Next
            </button>
          </nav>
        )}

        {editingRecord && (
          <AcademicRecordDialog
            application={editingRecord}
            onClose={() => setEditingRecord(null)}
            onSaved={(type, message) => {
              showNotice(type, message);
              loadApplications();
            }}
          />
        )}

        {pendingDelete && (
          <div style={modalOverlayStyle} role="dialog" aria-modal="true">
            <div style={deleteDialogStyle}>
              <span style={eyebrowStyle}>Delete Entry</span>
              <h2 style={dialogTitleStyle}>Remove applicant record?</h2>
              <p style={mutedTextStyle}>
                This will permanently delete the application entry for{" "}
                <strong>{pendingDelete.student_name}</strong>.
              </p>
              <div style={dialogDetailsStyle}>
                <p style={tableSubtextStyle}>
                  <strong>Scholarship:</strong> {pendingDelete.scholarship_title}
                </p>
                <p style={tableSubtextStyle}>
                  <strong>Email:</strong> {pendingDelete.email}
                </p>
              </div>
              <div style={dialogActionsStyle}>
                <button
                  type="button"
                  style={deleteBtnStyle}
                  onClick={confirmDeleteApplication}
                  disabled={deleting}
                >
                  {deleting ? "Deleting..." : "Delete Entry"}
                </button>
                <button
                  type="button"
                  style={buttonSecondaryStyle}
                  onClick={closeDeleteDialog}
                  disabled={deleting}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

const summaryRowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "16px",
  flexWrap: "wrap",
  marginBottom: "18px",
};

const summaryCardStyle = {
  ...cardStyle,
  display: "grid",
  gap: "4px",
  minWidth: "min(220px, 100%)",
};

const summaryCardsStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(190px, 100%), 1fr))",
  gap: "14px",
  flex: "1 1 620px",
};

const summaryNumberStyle = {
  color: colors.primary,
  fontSize: "36px",
};

const summaryActionsStyle = {
  display: "flex",
  gap: "10px",
  flexWrap: "wrap",
};

const approveBtnStyle = {
  ...buttonPrimaryStyle,
  background: colors.primary,
  borderColor: colors.primary,
  color: "#ffffff",
  minWidth: "98px",
  padding: "9px 12px",
  textAlign: "center",
};

const rejectBtnStyle = {
  ...buttonDangerStyle,
  minWidth: "98px",
  padding: "9px 12px",
  textAlign: "center",
};

const deleteBtnStyle = {
  ...buttonDangerStyle,
  background: "#7f1d1d",
  minWidth: "98px",
  padding: "9px 12px",
  textAlign: "center",
};

const modalOverlayStyle = {
  position: "fixed",
  inset: 0,
  background: "rgba(10, 12, 20, 0.4)",
  backdropFilter: "blur(12px) saturate(1.2)",
  WebkitBackdropFilter: "blur(12px) saturate(1.2)",
  animation: "scholarHubFadeIn 180ms ease both",
  display: "grid",
  placeItems: "center",
  padding: "clamp(12px, 4vw, 24px)",
  zIndex: 50,
};

const deleteDialogStyle = {
  ...cardStyle,
  ...glassStrongStyle,
  animation: "scholarHubSheetIn 320ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
  width: "min(100%, 460px)",
  display: "grid",
  gap: "14px",
};

const dialogTitleStyle = {
  margin: 0,
  color: colors.text,
  fontSize: "24px",
};

const dialogDetailsStyle = {
  display: "grid",
  gap: "6px",
  padding: "12px",
  borderRadius: "10px",
  background: colors.field,
  border: `1px solid ${colors.border}`,
};

const dialogActionsStyle = {
  display: "flex",
  gap: "10px",
  flexWrap: "wrap",
  justifyContent: "flex-end",
};

const scholarshipTabsStyle = {
  display: "flex",
  gap: "8px",
  flexWrap: "wrap",
  marginBottom: "16px",
};

const getScholarshipTabStyle = (active) => ({
  padding: "8px 16px",
  borderRadius: "999px",
  border: `1px solid ${active ? colors.primary : colors.border}`,
  background: active ? colors.primary : colors.surface,
  color: active ? "#fff" : colors.primaryDark,
  fontSize: "13px",
  fontWeight: 700,
  cursor: "pointer",
});

const progressCellStyle = {
  marginTop: "8px",
  minWidth: "260px",
};

const stageBtnStyle = {
  ...buttonSecondaryStyle,
  padding: "8px 12px",
  fontSize: "12.5px",
  whiteSpace: "nowrap",
};

const getScholarTypeStyle = (isOld) => ({
  ...statusPillStyle,
  justifyContent: "center",
  whiteSpace: "nowrap",
  ...(isOld
    ? {
        background: colors.field,
        color: colors.text,
        border: `1px solid ${colors.border}`,
      }
    : {
        background: "var(--viz-good-wash)",
        color: "var(--viz-good-ink)",
        border: "1px solid var(--viz-good-line)",
      }),
});

const getApplicantStatusStyle = (status) => {
  const normalizedStatus = String(status || "").toLowerCase();
  const statusColors =
    normalizedStatus === "approved"
      ? {
          background: "var(--viz-good-wash)",
          color: "var(--viz-good-ink)",
          border: "1px solid var(--viz-good-line)",
        }
      : normalizedStatus === "rejected"
        ? {
            background: "var(--viz-critical-wash)",
            color: "var(--viz-critical-ink)",
            border: "1px solid var(--viz-critical-line)",
          }
        : {
            background: colors.primarySoft,
            color: colors.primaryDark,
            border: "1px solid rgba(var(--sh-primary-rgb), 0.3)",
          };

  return {
    ...statusPillStyle,
    ...statusColors,
    minWidth: "108px",
    justifyContent: "center",
    borderRadius: "999px",
    padding: "7px 12px",
    lineHeight: 1,
    whiteSpace: "nowrap",
    textAlign: "center",
  };
};

const actionsStyle = {
  display: "flex",
  gap: "8px",
  flexWrap: "wrap",
};

const attachmentStackStyle = {
  display: "grid",
  gap: "10px",
  alignItems: "stretch",
  justifyItems: "stretch",
  width: "100%",
  minWidth: "min(210px, 100%)",
  maxWidth: "260px",
  margin: "0 auto",
};

const folderItemStyle = {
  display: "grid",
  gap: "8px",
  justifyItems: "stretch",
  padding: "12px",
  borderRadius: "8px",
  border: `1px solid ${colors.border}`,
  background: colors.field,
  width: "100%",
  minHeight: "118px",
  boxSizing: "border-box",
  textAlign: "left",
};

const folderTitleStyle = {
  color: colors.text,
  display: "block",
  fontSize: "13px",
  lineHeight: "1.35",
  overflowWrap: "anywhere",
};

const downloadLinkStyle = {
  ...buttonSecondaryStyle,
  alignSelf: "end",
  boxSizing: "border-box",
  minHeight: "34px",
  width: "100%",
  padding: "7px 10px",
  fontSize: "12px",
  textDecoration: "none",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  lineHeight: "1.2",
  textAlign: "center",
  whiteSpace: "nowrap",
};

const emailButtonStyle = {
  ...buttonPrimaryStyle,
  padding: "8px 10px",
  fontSize: "12px",
  textDecoration: "none",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "6px",
};

const iconStyle = {
  display: "block",
};

const tableSubtextStyle = {
  ...mutedTextStyle,
  fontSize: "13px",
};

const attachmentCellStyle = {
  ...tdStyle,
  textAlign: "center",
};

const filterBarStyle = {
  display: "flex",
  gap: "12px",
  flexWrap: "wrap",
  marginBottom: "16px",
};

const searchInputStyle = {
  ...inputStyle,
  flex: "1 1 280px",
  height: "44px",
};

const filterSelectStyle = {
  ...inputStyle,
  flex: "0 1 200px",
  height: "44px",
};

const paginationStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "14px",
  flexWrap: "wrap",
  marginTop: "18px",
};

const pageButtonStyle = {
  ...buttonSecondaryStyle,
  padding: "10px 18px",
};

const pageStatusStyle = {
  color: colors.muted,
  fontSize: "14px",
  fontWeight: "600",
};

const emptyStateStyle = {
  ...cardStyle,
  color: colors.muted,
  textAlign: "center",
};

const noticeStyle = {
  padding: "14px 16px",
  borderRadius: "12px",
  fontWeight: "700",
  marginBottom: "18px",
};

const successNoticeStyle = {
  background: "var(--viz-good-wash)",
  color: "var(--viz-good-ink)",
  border: "1px solid var(--viz-good-line)",
};

const errorNoticeStyle = {
  background: "var(--viz-critical-wash)",
  color: "var(--viz-critical-ink)",
  border: "1px solid var(--viz-critical-line)",
};

export default ManageApplicants;
