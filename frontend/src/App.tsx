import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { 
  Cpu, FastForward, PlusCircle, 
  Layers, Activity, BarChart2, Zap,
  Clock, AlertTriangle, CheckCircle, RefreshCw,
  Search, Filter, Trash2, X, Plus, Edit3, Upload, Info, Download, Play, Pause, Flame, HelpCircle
} from 'lucide-react';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8001/api').replace(/\/+$/, '');

interface Machine {
  machine_id: string;
  name: string;
  capability: string;
  status: string;
  current_job_id: string | null;
  current_operation_seq: number | null;
  remaining_processing_time: number;
  total_busy_time?: number;
}

interface Operation {
  sequence: number;
  name: string;
  machine_id: string;
  duration: number;
  status: string;
  start_time?: number | null;
  end_time?: number | null;
  setup_time?: number;
  alternative_machines?: string[];
}

interface Job {
  job_id: string;
  name: string;
  product_type: string;
  quantity: number;
  arrival_time: number;
  due_date: number;
  priority: number;
  status: string;
  operations: Operation[];
}

interface ScheduledTask {
  job_id: string;
  job_name: string;
  operation_sequence: number;
  operation_name: string;
  machine_id: string;
  start_time: number;
  end_time: number;
  duration: number;
  is_running: boolean;
  is_completed: boolean;
}

interface ScheduleResult {
  schedule_id: string;
  algorithm: string;
  created_at_sim_time: number;
  tasks: ScheduledTask[];
  metrics: {
    makespan: number;
    total_tardiness: number;
    max_tardiness: number;
    late_jobs_count: number;
    avg_waiting_time: number;
    avg_utilization: number;
    computation_time_ms: number;
    solver_status: string;
    machine_utilization?: Record<string, number>;
  };
  explanation: any;
}

// Lifecycle Status Enum / Types
type LifecycleStatus = 'COMPLETED' | 'IN_PROGRESS' | 'NEAR_COMPLETION' | 'LATE_AT_RISK' | 'QUEUED';

interface JobLifecycleView {
  job: Job;
  lifecycleStatus: LifecycleStatus;
  statusLabel: string;
  statusColor: string;
  statusBg: string;
  completedOps: number;
  totalOps: number;
  currentOpName: string;
  assignedMachine: string;
  actualOrSimStart: number | null;
  estimatedCompletion: number | null;
  remainingProcessing: number;
  dueTime: number;
  isLate: boolean;
  isAtRisk: boolean;
}

const sortMachinesNaturally = (machs: Machine[]): Machine[] => {
  return [...machs].sort((a, b) => {
    const numA = parseInt(a.machine_id.replace(/\D/g, ''), 10) || 0;
    const numB = parseInt(b.machine_id.replace(/\D/g, ''), 10) || 0;
    return numA - numB;
  });
};

export default function App() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [schedule, setSchedule] = useState<ScheduleResult | null>(null);
  const [comparison, setComparison] = useState<any>(null);
  const [recommendation, setRecommendation] = useState<any>(null);
  const [simStatus, setSimStatus] = useState<any>({ sim_time: 0 });
  const [selectedAlgo, setSelectedAlgo] = useState('CPSAT');
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [showAddJob, setShowAddJob] = useState(false);
  const [showUploadGuide, setShowUploadGuide] = useState(false);
  const [showOperatorTerminal, setShowOperatorTerminal] = useState(false);
  const [zoomHorizon, setZoomHorizon] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [toastEvents, setToastEvents] = useState<{ id: string; text: string; time: string }[]>([]);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1);
  const [inspectedTask, setInspectedTask] = useState<ScheduledTask | null>(null);
  const [editingJob, setEditingJob] = useState<any | null>(null);
  const [fileUploading, setFileUploading] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const getWriteConfig = () => {
    return {};
  };

  const formatApiError = (e: any, fallback: string): string => {
    if (e?.response?.status === 401) {
      return 'Unauthorized (HTTP 401): Enter a valid Demo Access Token in the top header before running state-changing actions.';
    }
    const detail = e?.response?.data?.detail;
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }
    if (Array.isArray(detail) && detail.length > 0) {
      return detail.map((d: any) => d.msg || JSON.stringify(d)).join('; ');
    }
    if (e?.message) {
      return `${fallback} (${e.message})`;
    }
    return fallback;
  };

  // Lifecycle Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [machineFilter, setMachineFilter] = useState<string>('ALL');

  // Gantt Hover Tooltip
  const [hoveredTask, setHoveredTask] = useState<ScheduledTask | null>(null);

  // New Job Form State
  const [newJob, setNewJob] = useState({
    job_id: `JOB_DYN_${Math.floor(100 + Math.random() * 900)}`,
    name: '',
    product_type: 'Custom Fabricated Component',
    quantity: 1,
    arrival_time: 0,
    due_date: 250,
    priority: 3,
    operations: [
      { sequence: 1, name: 'Pattern Making', machine_id: 'M1', duration: 0, status: 'PENDING', alternative_machines: [] as string[] }
    ]
  });

  const fetchData = async (includeInitialSchedule = false) => {
    try {
      const [mRes, jRes, simRes, recRes] = await Promise.all([
        axios.get(`${API_BASE}/machines`),
        axios.get(`${API_BASE}/jobs`),
        axios.get(`${API_BASE}/simulation/status`),
        axios.get(`${API_BASE}/ml/recommend`)
      ]);
      setMachines(sortMachinesNaturally(mRes.data));
      setJobs(jRes.data);
      setSimStatus(simRes.data);
      setRecommendation(recRes.data);
      if (includeInitialSchedule) {
        try {
          const [schedRes, compRes] = await Promise.all([
            axios.get(`${API_BASE}/schedules/latest`),
            axios.get(`${API_BASE}/schedules/compare`)
          ]);
          setSchedule(schedRes.data || null);
          setComparison(compRes.data || null);
        } catch {
          // Gracefully accept absence of initial schedule without halting shop floor load
          setSchedule(null);
        }
      }
    } catch (e: any) {
      setErrorMessage(e?.response?.data?.detail || "Unable to load initial shop floor state.");
    } finally {
      setInitialLoading(false);
    }
  };

  const runRecalculation = async (algo = selectedAlgo) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [recalcRes, compRes, mRes, jRes, simRes, recRes] = await Promise.all([
        axios.post(`${API_BASE}/schedules/recalculate?algorithm=${algo}`, null, getWriteConfig()),
        axios.get(`${API_BASE}/schedules/compare`),
        axios.get(`${API_BASE}/machines`),
        axios.get(`${API_BASE}/jobs`),
        axios.get(`${API_BASE}/simulation/status`),
        axios.get(`${API_BASE}/ml/recommend`)
      ]);
      setSchedule(recalcRes.data);
      setComparison(compRes.data);
      setMachines(sortMachinesNaturally(mRes.data));
      setJobs(jRes.data);
      setSimStatus(simRes.data);
      setRecommendation(recRes.data);
    } catch (e: any) {
      setErrorMessage(formatApiError(e, "Recalculation failed."));
    } finally {
      setLoading(false);
    }
  };

  const addToast = (text: string) => {
    const id = `${Date.now()}_${Math.random()}`;
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setToastEvents(prev => [{ id, text, time: timeStr }, ...prev.slice(0, 4)]);
    setTimeout(() => {
      setToastEvents(prev => prev.filter(t => t.id !== id));
    }, 4500);
  };

  const exportScheduleCSV = () => {
    // If schedule tasks exist, use them. If not, construct export rows from all registered jobs & completed operations.
    let exportRows: any[][] = [];
    if (schedule && schedule.tasks && schedule.tasks.length > 0) {
      exportRows = schedule.tasks.map(t => [
        `"${t.job_id}"`,
        `"${t.job_name}"`,
        t.operation_sequence,
        `"${t.operation_name}"`,
        t.machine_id,
        t.start_time,
        t.end_time,
        t.duration,
        t.is_completed ? "COMPLETED" : t.is_running ? "RUNNING" : "PLANNED"
      ]);
    } else if (jobs && jobs.length > 0) {
      jobs.forEach(j => {
        (j.operations || []).forEach(op => {
          exportRows.push([
            `"${j.job_id}"`,
            `"${j.name || j.job_id}"`,
            op.sequence,
            `"${op.name}"`,
            (op as any).assigned_machine_id || op.machine_id,
            (op as any).start_time !== null && (op as any).start_time !== undefined ? (op as any).start_time : 0,
            (op as any).end_time !== null && (op as any).end_time !== undefined ? (op as any).end_time : op.duration,
            op.duration,
            op.status || "COMPLETED"
          ]);
        });
      });
    }

    if (exportRows.length === 0) {
      alert("No schedule or job operations available to export. Register jobs or advance simulation first.");
      return;
    }

    const headers = ["Job ID", "Job Name", "Operation Sequence", "Operation Name", "Machine ID", "Start Time (hrs)", "End Time (hrs)", "Duration (hrs)", "Status"];
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...exportRows.map(e => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `production_schedule_${simStatus?.sim_time || 0}hrs.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    addToast("Exported production schedule to CSV.");
  };

  // Auto-play interval
  useEffect(() => {
    if (!isAutoPlaying) return;
    const interval = setInterval(() => {
      advanceSim(5, true);
    }, Math.max(1000, 3000 / playSpeed));
    return () => clearInterval(interval);
  }, [isAutoPlaying, playSpeed]);

  const advanceSim = async (mins: number, isAuto = false) => {
    setErrorMessage(null);
    try {
      const res = await axios.post(`${API_BASE}/simulation/advance?step_minutes=${mins}`, null, getWriteConfig());
      if (res.data?.events && res.data.events.length > 0) {
        res.data.events.forEach((ev: string) => addToast(ev));
      } else {
        addToast(`Clock advanced +${mins}m (Now t=${res.data?.current_sim_time ?? 0}m)`);
      }
      await runRecalculation();
    } catch (e: any) {
      if (isAuto) setIsAutoPlaying(false);
      setErrorMessage(formatApiError(e, "Failed to advance simulation clock."));
    }
  };

  const toggleMachineDowntime = async (m: Machine) => {
    setErrorMessage(null);
    try {
      if (m.status === 'DOWN' || m.status === 'MAINTENANCE') {
        await axios.post(`${API_BASE}/machines/${m.machine_id}/recover`, null, getWriteConfig());
      } else {
        await axios.post(`${API_BASE}/machines/${m.machine_id}/downtime?duration=20`, null, getWriteConfig());
      }
      await runRecalculation();
    } catch (e: any) {
      setErrorMessage(formatApiError(e, "Machine state update failed."));
    }
  };

  const resetToDemo = async () => {
    if (!window.confirm("Reset all jobs to the original 10 baseline demo jobs? Any newly registered dynamic jobs will be removed. Benchmarks remain completely preserved.")) {
      return;
    }
    try {
      setLoading(true);
      setErrorMessage(null);
      // Clear stale schedule immediately so Gantt never displays phantom jobs
      setSchedule(null);
      const res = await axios.post(`${API_BASE}/data/reset-demo`, null, getWriteConfig());
      if (res.data?.jobs) {
        setJobs(res.data.jobs);
      }
      if (res.data?.machines) {
        setMachines(sortMachinesNaturally(res.data.machines));
      }
      if (res.data?.sim_status) {
        setSimStatus(res.data.sim_status);
      }
      if (res.data?.schedule) {
        setSchedule(res.data.schedule);
      }
      // Refresh comparison matrix and recommendation
      try {
        const [compRes, recRes] = await Promise.all([
          axios.get(`${API_BASE}/schedules/compare`),
          axios.get(`${API_BASE}/ml/recommend`)
        ]);
        setComparison(compRes.data || null);
        setRecommendation(recRes.data || null);
      } catch {
        // Non-critical background telemetry refresh
      }
    } catch (e: any) {
      const msg = formatApiError(e, e.message || "Failed to reset demo.");
      setErrorMessage(msg);
      // Fallback state synchronization
      await fetchData(false);
    } finally {
      setLoading(false);
    }
  };

  const clearAllJobs = async () => {
    if (!window.confirm("Are you sure you want to CLEAR ALL jobs? This produces a genuine empty shop floor state. (Preserves benchmarks).")) {
      return;
    }
    try {
      setLoading(true);
      setErrorMessage(null);
      setSuccessMessage(null);
      setSchedule(null);
      setComparison(null);
      setRecommendation(null);
      await axios.post(`${API_BASE}/data/clear-all`, null, getWriteConfig());
      setJobs([]);
      setSuccessMessage("All jobs have been cleared. Shop floor is in empty state.");
      await fetchData(false);
    } catch (e: any) {
      setErrorMessage(formatApiError(e, "Failed to clear jobs."));
    } finally {
      setLoading(false);
    }
  };

  const deleteJob = async (jobId: string) => {
    if (!window.confirm(`Are you sure you want to delete job '${jobId}'?`)) {
      return;
    }
    try {
      setLoading(true);
      setErrorMessage(null);
      setSuccessMessage(null);
      const res = await axios.delete(`${API_BASE}/jobs/${encodeURIComponent(jobId)}`, getWriteConfig());
      setSuccessMessage(`Job ${jobId} deleted successfully.`);
      if (res.data?.schedule) {
        setSchedule(res.data.schedule);
      } else if (res.data?.remaining_jobs_count === 0) {
        setSchedule(null);
      }
      await fetchData(false);
    } catch (e: any) {
      setErrorMessage(formatApiError(e, `Failed to delete job '${jobId}'.`));
    } finally {
      setLoading(false);
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      setFileUploading(true);
      setLoading(true);
      setErrorMessage(null);
      let res;
      try {
        res = await axios.post(`${API_BASE}/jobs/upload`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      } catch (err: any) {
        if (err?.response?.status === 405) {
          res = await axios.put(`${API_BASE}/jobs/upload`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' }
          });
        } else {
          throw err;
        }
      }
      addToast(res.data?.message || 'Jobs uploaded successfully!');
      await runRecalculation();
      await fetchData(false);
    } catch (e: any) {
      setErrorMessage(formatApiError(e, 'Failed to upload jobs file.'));
    } finally {
      setFileUploading(false);
      setLoading(false);
      if (event.target) event.target.value = '';
    }
  };

  const handleUpdateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJob) return;
    try {
      setLoading(true);
      setErrorMessage(null);
      await axios.put(`${API_BASE}/jobs/${encodeURIComponent(editingJob.job_id)}`, editingJob, getWriteConfig());
      addToast(`Job ${editingJob.job_id} updated successfully.`);
      setEditingJob(null);
      await runRecalculation();
      await fetchData(false);
    } catch (e: any) {
      setErrorMessage(formatApiError(e, `Failed to update job ${editingJob.job_id}.`));
    } finally {
      setLoading(false);
    }
  };

  // Add Operation to Form
  const handleAddOperation = () => {
    setNewJob(prev => {
      const nextSeq = prev.operations.length + 1;
      // Default to next machine modulo 10
      const defaultMachine = machines.length > 0 
        ? machines[(nextSeq - 1) % machines.length].machine_id 
        : 'M1';
      const mObj = machines.find(m => m.machine_id === defaultMachine);
      const opName = mObj ? mObj.capability : `Stage ${nextSeq}`;
      return {
        ...prev,
        operations: [
          ...prev.operations,
          {
            sequence: nextSeq,
            name: opName,
            machine_id: defaultMachine,
            duration: 0, // Explicitly 0 placeholder, user must enter > 0
            status: 'PENDING',
            alternative_machines: []
          }
        ]
      };
    });
  };

  // Remove Operation from Form
  const handleRemoveOperation = (index: number) => {
    if (newJob.operations.length <= 1) {
      alert("A job must contain at least one operation.");
      return;
    }
    setNewJob(prev => {
      const filtered = prev.operations.filter((_, i) => i !== index);
      // Re-index sequences
      const reindexed = filtered.map((op, idx) => ({ ...op, sequence: idx + 1 }));
      return { ...prev, operations: reindexed };
    });
  };

  // Form Submission Validation
  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Validation 1: Job ID
    if (!newJob.job_id.trim()) {
      alert("Job ID cannot be blank.");
      return;
    }

    // Validation 2: Job Name
    if (!newJob.name.trim()) {
      alert("Job name / product name cannot be blank.");
      return;
    }

    // Validation 3: Operations count
    if (newJob.operations.length === 0) {
      alert("A job must contain at least one operation.");
      return;
    }

    // Validation 4: Positive duration check
    for (const op of newJob.operations) {
      if (op.duration <= 0) {
        alert(`Operation ${op.sequence} (${op.name}) duration must be greater than zero minutes. (Zero is just a placeholder).`);
        return;
      }
      if (!op.machine_id) {
        alert(`Operation ${op.sequence} must have an eligible machine selected.`);
        return;
      }
    }

    // Validation 5: Due date
    if (newJob.due_date <= 0) {
      alert("Due date must be a positive number of minutes.");
      return;
    }

    try {
      setLoading(true);
      setShowAddJob(false);
      setSuccessMessage(`Registering job ${newJob.job_id}...`);
      await axios.post(`${API_BASE}/jobs`, newJob, getWriteConfig());
      setSuccessMessage(`Job ${newJob.job_id} registered successfully.`);
      await runRecalculation();
      // Generate next random ID and reset form with empty positive fields
      setNewJob({
        job_id: `JOB_DYN_${Math.floor(100 + Math.random() * 900)}`,
        name: '',
        product_type: 'Custom Component',
        quantity: 1,
        arrival_time: simStatus.sim_time,
        due_date: simStatus.sim_time + 200,
        priority: 3,
        operations: [
          { sequence: 1, name: 'Pattern Making', machine_id: 'M1', duration: 0, status: 'PENDING', alternative_machines: [] }
        ]
      });
    } catch (e: any) {
      setShowAddJob(true);
      const msg = formatApiError(e, "Failed to add job.");
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(true);
  }, []);

  // Compute Job Lifecycle States
  const currentSim = simStatus.sim_time || 0;
  const scheduledTasks = schedule?.tasks || [];

  const lifecycleData: JobLifecycleView[] = useMemo(() => {
    return jobs.map(j => {
      const ops = j.operations || [];
      const totalOps = ops.length;
      const completedOps = ops.filter(o => o.status === 'COMPLETED').length;
      const runningOp = ops.find(o => o.status === 'RUNNING');
      const pendingOps = ops.filter(o => o.status === 'PENDING');

      // Remaining duration
      const remainingProcessing = ops.reduce((acc, op) => {
        if (op.status === 'COMPLETED') return acc;
        if (op.status === 'RUNNING') {
          const m = machines.find(mach => mach.machine_id === op.machine_id);
          return acc + (m ? m.remaining_processing_time : op.duration);
        }
        return acc + op.duration;
      }, 0);

      // Estimated completion from schedule
      const jTasks = scheduledTasks.filter(t => t.job_id === j.job_id);
      const estimatedCompletion = jTasks.length > 0 
        ? Math.max(...jTasks.map(t => t.end_time))
        : null;

      // Start time
      const actualOrSimStart = jTasks.length > 0 
        ? Math.min(...jTasks.map(t => t.start_time))
        : (ops[0]?.start_time ?? null);

      // Current op & machine
      let currentOpName = 'All Completed';
      let assignedMachine = '-';
      if (runningOp) {
        currentOpName = `Op ${runningOp.sequence}: ${runningOp.name}`;
        assignedMachine = runningOp.machine_id;
      } else if (pendingOps.length > 0) {
        currentOpName = `Op ${pendingOps[0].sequence}: ${pendingOps[0].name}`;
        assignedMachine = pendingOps[0].machine_id;
      }

      // 1. Fully Completed: All operations completed or marked completed
      const isCompleted = j.status === 'COMPLETED' || (totalOps > 0 && completedOps === totalOps);

      // 2. Really started with unfinished work remaining (cannot be completed)
      const hasStartedUnfinished = !isCompleted && totalOps > 0 && completedOps < totalOps && (
        Boolean(runningOp) || completedOps > 0
      );

      // 3. Near completion: has started, still has unfinished work, and meets >= 70% ops done or <= 35m remaining
      const isNearCompletion = hasStartedUnfinished && (
        (totalOps > 1 && (completedOps / totalOps) >= 0.70) ||
        remainingProcessing <= 35.0
      );

      // 4. In Progress: has started with unfinished work, but has not yet reached Near Completion
      const isInProgress = hasStartedUnfinished && !isNearCompletion;

      // 5. Late / At Risk definitions
      const isLateAlready = !isCompleted && currentSim > j.due_date;
      const isPredictedLate = !isCompleted && estimatedCompletion !== null && estimatedCompletion > j.due_date;
      const isAtRisk = isLateAlready || isPredictedLate;

      let lifecycleStatus: LifecycleStatus = 'QUEUED';
      let statusLabel = 'Queued';
      let statusColor = '#38bdf8';
      let statusBg = 'rgba(56, 189, 248, 0.15)';

      if (isCompleted) {
        lifecycleStatus = 'COMPLETED';
        statusLabel = 'Completed';
        statusColor = '#10b981';
        statusBg = 'rgba(16, 185, 129, 0.15)';
      } else if (isNearCompletion) {
        lifecycleStatus = 'NEAR_COMPLETION';
        statusLabel = 'Near Completion';
        statusColor = '#a855f7';
        statusBg = 'rgba(168, 85, 247, 0.18)';
      } else if (isInProgress) {
        lifecycleStatus = 'IN_PROGRESS';
        statusLabel = 'In Progress';
        statusColor = '#eab308';
        statusBg = 'rgba(234, 179, 8, 0.15)';
      } else {
        lifecycleStatus = 'QUEUED';
        statusLabel = 'Queued';
        statusColor = '#38bdf8';
        statusBg = 'rgba(56, 189, 248, 0.15)';
      }

      return {
        job: j,
        lifecycleStatus,
        statusLabel,
        statusColor,
        statusBg,
        completedOps,
        totalOps,
        currentOpName,
        assignedMachine,
        actualOrSimStart,
        estimatedCompletion,
        remainingProcessing: round1(remainingProcessing),
        dueTime: j.due_date,
        isLate: isLateAlready,
        isAtRisk
      };
    });
  }, [jobs, machines, scheduledTasks, currentSim]);

  // Filtered Lifecycle Data
  const filteredLifecycle = useMemo(() => {
    return lifecycleData.filter(item => {
      // Search
      const matchesSearch = 
        item.job.job_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.job.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.job.product_type.toLowerCase().includes(searchQuery.toLowerCase());
      if (!matchesSearch) return false;

      // Status
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'LATE_AT_RISK') {
          if (!item.isAtRisk && !item.isLate) return false;
        } else if (item.lifecycleStatus !== statusFilter) {
          return false;
        }
      }

      // Machine
      if (machineFilter !== 'ALL') {
        const hasMachine = item.job.operations.some(op => op.machine_id === machineFilter);
        if (!hasMachine) return false;
      }

      return true;
    });
  }, [lifecycleData, searchQuery, statusFilter, machineFilter]);

  // Lifecycle Summary Counts
  const summaryCounts = useMemo(() => {
    const counts = { QUEUED: 0, IN_PROGRESS: 0, NEAR_COMPLETION: 0, COMPLETED: 0, LATE_AT_RISK: 0 };
    lifecycleData.forEach(item => {
      counts[item.lifecycleStatus]++;
      if (item.isLate || item.isAtRisk) {
        counts.LATE_AT_RISK++;
      }
    });
    return counts;
  }, [lifecycleData]);

  const priorityBadges = (p: number) => {
    switch (p) {
      case 5:
        return { label: 'P5 Critical', color: '#f43f5e', bg: 'rgba(244, 63, 94, 0.2)' };
      case 4:
        return { label: 'P4 High', color: '#fb923c', bg: 'rgba(251, 146, 60, 0.2)' };
      case 3:
        return { label: 'P3 Normal', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.2)' };
      case 2:
        return { label: 'P2 Low', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.2)' };
      case 1:
      default:
        return { label: 'P1 Routine', color: '#64748b', bg: 'rgba(100, 116, 139, 0.2)' };
    }
  };

  const naturalHorizon = schedule?.metrics.makespan ? Math.max(schedule.metrics.makespan, 200) : 250;
  const maxHorizon = zoomHorizon || naturalHorizon;

  function round1(v: number) {
    return Math.round(v * 10) / 10;
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0b1120', color: '#f8fafc', fontFamily: 'system-ui, -apple-system, sans-serif', padding: '20px 24px' }}>
      
      {/* Top Header */}
      <header className="responsive-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Cpu style={{ color: '#38bdf8', width: 34, height: 34 }} />
            <div>
              <h1 style={{ fontSize: '22px', fontWeight: 800, margin: 0, letterSpacing: '-0.5px' }}>
                AI Dynamic Job-Shop Scheduling System
              </h1>
            </div>
            <button
              onClick={() => {
                setShowTour(true);
                setTourStep(0);
              }}
              title="Interactive system guide and feature walkthrough"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                backgroundColor: 'rgba(56, 189, 248, 0.15)',
                border: '1px solid #38bdf8',
                color: '#38bdf8',
                padding: '4px 10px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: 700,
                marginLeft: '6px'
              }}
            >
              <HelpCircle size={14} /> How It Works
            </button>
          </div>
        </div>

        {/* Action Controls & Clock */}
        <div className="responsive-header-actions">
          {/* Dynamic Workload Indicator */}
          <div style={{ backgroundColor: '#1e293b', padding: '6px 12px', borderRadius: '6px', border: '1px solid #334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Info size={14} color="#38bdf8" />
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>
              Workload:{' '}
              <strong style={{ color: '#cbd5e1' }}>
                {(() => {
                  if (jobs.length === 0) return 'No Workload (Empty)';
                  const hasCustom = jobs.some(j => j.job_id.startsWith('JOB_DYN') || !j.job_id.startsWith('JOB_0'));
                  if (jobs.length === 10 && !hasCustom) return '10 Baseline Demo Jobs';
                  return 'Demo Workload + Dynamic User Jobs';
                })()}
              </strong>
            </span>
          </div>

          {/* Group 1: Sim Clock & Granular Step Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#1e293b', padding: '6px 12px', borderRadius: '8px', border: '1px solid #334155', flexWrap: 'wrap' }}>
            <div style={{ marginRight: '4px' }}>
              <span style={{ fontSize: '10px', color: '#94a3b8', textTransform: 'uppercase', display: 'block', lineHeight: 1 }}>Sim Clock</span>
              <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#38bdf8' }}>{currentSim} hrs</div>
            </div>
            {[1, 2, 3, 5, 15, 30, 60].map(hrs => (
              <button 
                key={hrs}
                onClick={() => advanceSim(hrs)} 
                disabled={loading}
                title={`Fast forward simulation by ${hrs} hour${hrs > 1 ? 's' : ''}`}
                style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  gap: '3px', 
                  backgroundColor: loading ? '#1e3a8a' : (hrs <= 3 ? '#3b82f6' : hrs === 5 ? '#2563eb' : hrs === 15 ? '#1d4ed8' : hrs === 30 ? '#0284c7' : '#0369a1'), 
                  border: 'none', 
                  color: '#fff', 
                  padding: '6px 8px', 
                  borderRadius: '5px', 
                  cursor: loading ? 'wait' : 'pointer', 
                  fontWeight: 600, 
                  fontSize: '11px',
                  whiteSpace: 'nowrap'
                }}
              >
                <FastForward size={12} /> +{hrs}h
              </button>
            ))}

            {/* Auto Play Simulation */}
            <div style={{ display: 'flex', alignItems: 'center', backgroundColor: '#0f172a', borderRadius: '5px', border: '1px solid #334155', padding: '2px', marginLeft: '4px' }}>
              <button
                onClick={() => setIsAutoPlaying(prev => !prev)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  backgroundColor: isAutoPlaying ? '#ef4444' : '#10b981',
                  color: '#fff',
                  border: 'none',
                  padding: '5px 8px',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '11px',
                  whiteSpace: 'nowrap'
                }}
              >
                {isAutoPlaying ? <Pause size={12} /> : <Play size={12} />}
                {isAutoPlaying ? 'Pause Sim' : 'Auto Play'}
              </button>
              {isAutoPlaying && (
                <div style={{ display: 'flex', gap: '2px', padding: '0 4px' }}>
                  {[1, 2, 5].map(spd => (
                    <button
                      key={spd}
                      onClick={() => setPlaySpeed(spd)}
                      style={{
                        backgroundColor: playSpeed === spd ? '#2563eb' : 'transparent',
                        color: playSpeed === spd ? '#fff' : '#94a3b8',
                        border: 'none',
                        borderRadius: '3px',
                        padding: '2px 5px',
                        fontSize: '10px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Group 2: Action Buttons (Export, Upload, Add, Reset, Clear) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button 
              onClick={exportScheduleCSV}
              title="Export current Gantt schedule and job dispatches as CSV"
              style={{ display: 'flex', alignItems: 'center', gap: '5px', backgroundColor: '#0f172a', border: '1px solid #38bdf8', color: '#38bdf8', padding: '7px 11px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '12px', whiteSpace: 'nowrap' }}
            >
              <Download size={13} /> Export CSV
            </button>
            <button 
              onClick={() => setShowUploadGuide(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#0284c7', border: 'none', color: '#fff', padding: '7px 13px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '12px', whiteSpace: 'nowrap', boxShadow: '0 2px 4px rgba(2,132,199,0.3)' }}
              title="View Excel spreadsheet format guide, download sample template, and upload jobs"
            >
              <Upload size={14} /> {fileUploading ? 'Uploading...' : 'Upload Excel / Guide'}
            </button>
            <button 
              onClick={() => setShowOperatorTerminal(true)}
              title="Touchscreen view for factory floor operators to mark operations complete or report jams"
              style={{ display: 'flex', alignItems: 'center', gap: '5px', backgroundColor: '#7c3aed', border: 'none', color: '#fff', padding: '7px 12px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '12px', whiteSpace: 'nowrap', boxShadow: '0 2px 4px rgba(124,58,237,0.3)' }}
            >
              <Cpu size={14} /> Shop Floor Touchscreen
            </button>
            <button 
              onClick={() => setShowAddJob(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '5px', backgroundColor: '#059669', border: 'none', color: '#fff', padding: '7px 13px', borderRadius: '6px', cursor: 'pointer', fontWeight: 700, fontSize: '12px', whiteSpace: 'nowrap' }}
            >
              <PlusCircle size={15} /> Add Dynamic Job
            </button>
            <button 
              onClick={resetToDemo}
              title="Reset dynamic additions back to clean demo workload (preserves benchmark instances)"
              style={{ display: 'flex', alignItems: 'center', gap: '5px', backgroundColor: '#334155', border: 'none', color: '#cbd5e1', padding: '7px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', whiteSpace: 'nowrap' }}
            >
              <RefreshCw size={13} /> Reset Demo
            </button>
            <button
              onClick={clearAllJobs}
              title="Clear all jobs and schedules to inspect an empty shop floor state"
              style={{ display: 'flex', alignItems: 'center', gap: '5px', backgroundColor: '#451a03', border: '1px solid #78350f', color: '#fed7aa', padding: '7px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', whiteSpace: 'nowrap' }}
            >
              <Trash2 size={13} /> Clear All
            </button>
          </div>
        </div>
      </header>

      {/* Simulation Engine Status Banner */}
      {(() => {
        const busyMachinesCount = machines.filter(m => m.status === 'BUSY').length;
        const runningJobsCount = summaryCounts.IN_PROGRESS + summaryCounts.NEAR_COMPLETION;
        const isRunning = Boolean(simStatus?.is_running);
        const simTime = Number(simStatus?.sim_time ?? currentSim ?? 0);

        // Derive guidance message strictly based on actual backend state
        let bannerMessage = '';
        let bannerColor = '#fbbf24'; // amber default
        if (isRunning) {
          bannerMessage = 'Simulation actively advancing.';
          bannerColor = '#34d399'; // emerald
        } else if (simTime <= 0.001 && busyMachinesCount === 0) {
          bannerMessage = 'Simulation not started. Advance simulation time to begin physical machine dispatch.';
          bannerColor = '#38bdf8'; // sky blue
        } else {
          bannerMessage = 'Simulation paused. Resume or advance simulation to continue production.';
          bannerColor = '#fbbf24'; // amber
        }

        return (
          <div style={{ backgroundColor: '#1e293b', padding: '10px 16px', borderRadius: '8px', border: '1px solid #334155', marginBottom: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ 
                width: '10px', 
                height: '10px', 
                borderRadius: '50%', 
                backgroundColor: isRunning ? '#10b981' : '#f59e0b',
                boxShadow: isRunning ? '0 0 8px #10b981' : '0 0 8px #f59e0b'
              }} />
              <span style={{ fontSize: '12px', color: '#cbd5e1' }}>
                <strong>Engine State:</strong> {isRunning ? 'Active Simulation' : 'Simulation Paused'} (Clock: {simTime} hrs, Version: v{simStatus?.state_version ?? 1})
              </span>
              <span style={{ 
                fontSize: '11px', 
                padding: '2px 8px', 
                borderRadius: '4px', 
                backgroundColor: busyMachinesCount > 0 ? 'rgba(234, 179, 8, 0.2)' : 'rgba(100, 116, 139, 0.2)',
                color: busyMachinesCount > 0 ? '#fde047' : '#94a3b8',
                fontWeight: 600
              }}>
                Shop Floor Execution: {busyMachinesCount} Machine{busyMachinesCount !== 1 ? 's' : ''} Busy | {runningJobsCount} Job{runningJobsCount !== 1 ? 's' : ''} Running
              </span>
            </div>
            <div style={{ fontSize: '12px', color: bannerColor, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Info size={14} color={bannerColor} />
              <span>{bannerMessage}</span>
            </div>
          </div>
        );
      })()}

      {/* Success alert banner */}
      {successMessage && (
        <div style={{ backgroundColor: '#064e3b', border: '1px solid #059669', color: '#a7f3d0', padding: '10px 14px', borderRadius: '6px', marginBottom: '16px', fontSize: '13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <CheckCircle size={15} color="#34d399" />
            <strong>Success:</strong> {successMessage}
          </span>
          <button onClick={() => setSuccessMessage(null)} style={{ background: 'none', border: 'none', color: '#a7f3d0', cursor: 'pointer' }}>✕</button>
        </div>
      )}

      {/* Initial Cold Start / Loading Banner */}
      {initialLoading && (
        <div style={{ backgroundColor: 'rgba(56, 189, 248, 0.12)', border: '1px solid #0284c7', color: '#bae6fd', padding: '12px 18px', borderRadius: '8px', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px' }}>
          <RefreshCw size={16} style={{ animation: 'spin 1s linear infinite' }} />
          <span><strong>Connecting to Factory Production Engine:</strong> Initializing live database state and loading machine telemetry...</span>
          <style>{`@keyframes spin { 100% { transform: rotate(360deg); } }`}</style>
        </div>
      )}

      {/* Error alert banner */}
      {errorMessage && (
        <div style={{ backgroundColor: '#451a03', border: '1px solid #b45309', color: '#fed7aa', padding: '10px 14px', borderRadius: '6px', marginBottom: '16px', fontSize: '13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span><strong>Notice:</strong> {errorMessage}</span>
          <button onClick={() => setErrorMessage(null)} style={{ background: 'none', border: 'none', color: '#fed7aa', cursor: 'pointer' }}>✕</button>
        </div>
      )}

      {/* Quick Metrics Bar */}
      {schedule && (
        <div className="responsive-metrics-grid">
          <div style={{ backgroundColor: '#1e293b', padding: '14px', borderRadius: '8px', borderLeft: '4px solid #38bdf8' }}>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>Makespan (Cmax)</span>
            <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '2px' }}>{schedule.metrics.makespan} hrs</div>
          </div>
          <div style={{ backgroundColor: '#1e293b', padding: '14px', borderRadius: '8px', borderLeft: '4px solid #f43f5e' }}>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>Total Tardiness</span>
            <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '2px', color: schedule.metrics.total_tardiness > 0 ? '#f87171' : '#f8fafc' }}>{schedule.metrics.total_tardiness} hrs</div>
          </div>
          <div style={{ backgroundColor: '#1e293b', padding: '14px', borderRadius: '8px', borderLeft: '4px solid #eab308' }}>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>Late Jobs</span>
            <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '2px', color: schedule.metrics.late_jobs_count > 0 ? '#facc15' : '#f8fafc' }}>{schedule.metrics.late_jobs_count} of {jobs.length}</div>
          </div>
          <div style={{ backgroundColor: '#1e293b', padding: '14px', borderRadius: '8px', borderLeft: '4px solid #10b981' }}>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>Avg Waiting Time</span>
            <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '2px' }}>{schedule.metrics.avg_waiting_time} hrs</div>
          </div>
          <div style={{ backgroundColor: '#1e293b', padding: '14px', borderRadius: '8px', borderLeft: '4px solid #8b5cf6' }}>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>Planned Schedule Utilization</span>
            <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '2px' }}>{schedule.metrics.avg_utilization}%</div>
            <span style={{ fontSize: '10px', color: '#64748b' }}>denom: Makespan ({schedule.metrics.makespan} hrs)</span>
          </div>
          <div style={{ backgroundColor: '#1e293b', padding: '14px', borderRadius: '8px', borderLeft: '4px solid #06b6d4' }}>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>Solver Status / Latency</span>
            <div style={{ fontSize: '15px', fontWeight: 'bold', marginTop: '2px', color: '#38bdf8' }}>{schedule.metrics.solver_status}</div>
            <span style={{ fontSize: '11px', color: '#64748b' }}>{schedule.metrics.computation_time_ms} ms</span>
          </div>
        </div>
      )}

      {/* TASK 3: PRODUCTION JOB LIFECYCLE DASHBOARD */}
      <div style={{ backgroundColor: '#1e293b', padding: '18px 20px', borderRadius: '8px', border: '1px solid #334155', marginBottom: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Clock size={19} color="#38bdf8" />
            <h2 style={{ fontSize: '17px', fontWeight: 800, margin: 0 }}>
              Production Job Lifecycle Dashboard
            </h2>
            <span style={{ fontSize: '11px', color: '#94a3b8', backgroundColor: '#0f172a', padding: '2px 8px', borderRadius: '4px' }}>
              Real-Time Shop Floor State
            </span>
          </div>

          {/* Lifecycle Summary Badges */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', backgroundColor: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', fontWeight: 600 }}>
              Queued (Waiting Dispatch): {summaryCounts.QUEUED}
            </span>
            <span style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', backgroundColor: 'rgba(234, 179, 8, 0.15)', color: '#facc15', fontWeight: 600 }}>
              Running / In Progress: {summaryCounts.IN_PROGRESS}
            </span>
            <span style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', backgroundColor: 'rgba(168, 85, 247, 0.15)', color: '#c084fc', fontWeight: 600 }}>
              Near Completion: {summaryCounts.NEAR_COMPLETION}
            </span>
            <span style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', backgroundColor: 'rgba(16, 185, 129, 0.15)', color: '#34d399', fontWeight: 600 }}>
              Completed: {summaryCounts.COMPLETED}
            </span>
            <span style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', backgroundColor: 'rgba(244, 63, 94, 0.18)', color: '#fb7185', fontWeight: 600 }}>
              Late / At Risk: {summaryCounts.LATE_AT_RISK}
            </span>
          </div>
        </div>

        {/* Filter / Search Bar */}
        <div style={{ display: 'flex', gap: '12px', marginBottom: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1', minWidth: '200px' }}>
            <Search size={14} style={{ position: 'absolute', left: '10px', top: '10px', color: '#64748b' }} />
            <input 
              type="text" 
              placeholder="Search by Job ID, Product Name, or Type..." 
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              style={{ width: '100%', padding: '7px 10px 7px 32px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '6px', fontSize: '12px', boxSizing: 'border-box' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Filter size={14} color="#94a3b8" />
            <select 
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              style={{ backgroundColor: '#0f172a', border: '1px solid #334155', color: '#cbd5e1', padding: '6px 10px', borderRadius: '6px', fontSize: '12px' }}
            >
              <option value="ALL">All Statuses ({jobs.length})</option>
              <option value="QUEUED">Queued / Waiting ({summaryCounts.QUEUED})</option>
              <option value="IN_PROGRESS">In Progress ({summaryCounts.IN_PROGRESS})</option>
              <option value="NEAR_COMPLETION">Near Completion ({summaryCounts.NEAR_COMPLETION})</option>
              <option value="COMPLETED">Completed ({summaryCounts.COMPLETED})</option>
              <option value="LATE_AT_RISK">Late / At Risk ({summaryCounts.LATE_AT_RISK})</option>
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', color: '#94a3b8' }}>Machine:</span>
            <select 
              value={machineFilter}
              onChange={e => setMachineFilter(e.target.value)}
              style={{ backgroundColor: '#0f172a', border: '1px solid #334155', color: '#cbd5e1', padding: '6px 10px', borderRadius: '6px', fontSize: '12px' }}
            >
              <option value="ALL">All Machines (M1–M10)</option>
              {machines.map(m => (
                <option key={m.machine_id} value={m.machine_id}>{m.machine_id} - {m.name}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Lifecycle Table */}
        <div style={{ overflowX: 'auto', borderRadius: '6px', border: '1px solid #334155' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12px', minWidth: '980px' }}>
            <thead>
              <tr style={{ backgroundColor: '#0f172a', borderBottom: '1px solid #334155', color: '#94a3b8' }}>
                <th style={{ padding: '9px 12px' }}>Job ID / Product</th>
                <th style={{ padding: '9px 12px' }}>Status</th>
                <th style={{ padding: '9px 12px' }}>Current / Next Stage</th>
                <th style={{ padding: '9px 12px' }}>Assigned M/C</th>
                <th style={{ padding: '9px 12px' }}>Progress</th>
                <th style={{ padding: '9px 12px' }}>Sim Start</th>
                <th style={{ padding: '9px 12px' }}>Est. Done</th>
                <th style={{ padding: '9px 12px' }}>Due Time</th>
                <th style={{ padding: '9px 12px' }}>Remaining</th>
                <th style={{ padding: '9px 12px' }}>Risk Indicator</th>
                <th style={{ padding: '9px 12px', textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredLifecycle.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
                    No jobs match the current filter or search criteria.
                  </td>
                </tr>
              ) : (
                filteredLifecycle.map((item) => (
                  <tr 
                    key={item.job.job_id} 
                    style={{ 
                      borderBottom: '1px solid #1e293b', 
                      backgroundColor: item.isLate ? 'rgba(244, 63, 94, 0.05)' : 'transparent' 
                    }}
                  >
                    <td style={{ padding: '9px 12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <div style={{ fontWeight: 700, color: '#f8fafc' }}>{item.job.job_id}</div>
                        {(() => {
                          const badge = priorityBadges(item.job.priority);
                          return (
                            <span style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: '4px',
                              color: badge.color,
                              backgroundColor: badge.bg,
                              border: `1px solid ${badge.color}40`
                            }}>
                              {badge.label}
                            </span>
                          );
                        })()}
                      </div>
                      <div style={{ fontSize: '11px', color: '#94a3b8' }}>{item.job.name} ({item.job.product_type})</div>
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <span style={{ 
                        fontSize: '11px', 
                        fontWeight: 700, 
                        padding: '3px 8px', 
                        borderRadius: '4px',
                        backgroundColor: item.statusBg,
                        color: item.statusColor,
                        whiteSpace: 'nowrap'
                      }}>
                        {item.statusLabel}
                      </span>
                    </td>
                    <td style={{ padding: '9px 12px', color: '#cbd5e1' }}>
                      {item.currentOpName}
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      {item.assignedMachine !== '-' ? (
                        <span style={{ fontWeight: 700, color: '#38bdf8' }}>{item.assignedMachine}</span>
                      ) : (
                        <span style={{ color: '#64748b' }}>-</span>
                      )}
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontWeight: 600 }}>{item.completedOps}/{item.totalOps}</span>
                        <div style={{ width: '50px', height: '6px', backgroundColor: '#334155', borderRadius: '3px', overflow: 'hidden' }}>
                          <div style={{ 
                            width: `${item.totalOps > 0 ? (item.completedOps / item.totalOps) * 100 : 0}%`, 
                            height: '100%', 
                            backgroundColor: item.completedOps === item.totalOps ? '#10b981' : '#38bdf8' 
                          }} />
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: '9px 12px', color: '#cbd5e1' }}>
                      {item.actualOrSimStart !== null ? `${item.actualOrSimStart} hrs` : '-'}
                    </td>
                    <td style={{ padding: '9px 12px', color: item.isAtRisk ? '#f43f5e' : '#cbd5e1', fontWeight: item.isAtRisk ? 700 : 400 }}>
                      {item.estimatedCompletion !== null ? `${item.estimatedCompletion} hrs` : '-'}
                    </td>
                    <td style={{ padding: '9px 12px', color: '#cbd5e1' }}>
                      {item.dueTime} hrs
                    </td>
                    <td style={{ padding: '9px 12px', color: '#cbd5e1' }}>
                      {item.remainingProcessing > 0 ? `${item.remainingProcessing} hrs` : '0 hrs'}
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      {item.isLate ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#f43f5e', fontSize: '11px', fontWeight: 700 }}>
                          <AlertTriangle size={12} /> Late ({round1(currentSim - item.dueTime)} hrs)
                        </span>
                      ) : item.isAtRisk ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#f97316', fontSize: '11px', fontWeight: 600 }}>
                          <AlertTriangle size={12} /> Risk (Slack &lt; 0)
                        </span>
                      ) : item.lifecycleStatus === 'COMPLETED' ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#10b981', fontSize: '11px' }}>
                          <CheckCircle size={12} /> Complete
                        </span>
                      ) : (
                        <span style={{ color: '#10b981', fontSize: '11px' }}>On Schedule</span>
                      )}
                    </td>
                    <td style={{ padding: '9px 12px', textAlign: 'center' }}>
                      {item.lifecycleStatus !== 'COMPLETED' && item.lifecycleStatus !== 'IN_PROGRESS' && (
                        <button
                          onClick={() => setEditingJob(JSON.parse(JSON.stringify(item.job)))}
                          title={`Edit unstarted job ${item.job.job_id}`}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#38bdf8',
                            cursor: 'pointer',
                            padding: '4px',
                            marginRight: '6px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <Edit3 size={14} />
                        </button>
                      )}
                        <button
                          onClick={() => deleteJob(item.job.job_id)}
                        disabled={item.lifecycleStatus === 'IN_PROGRESS'}
                        title={item.lifecycleStatus === 'IN_PROGRESS' ? 'Cannot delete while actively running' : `Delete job ${item.job.job_id}`}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: item.lifecycleStatus === 'IN_PROGRESS' ? '#475569' : '#f43f5e',
                          cursor: item.lifecycleStatus === 'IN_PROGRESS' ? 'not-allowed' : 'pointer',
                          padding: '4px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Main Grid: Machine Telemetry & AI Strategy Recommendation */}
      <div className="responsive-main-grid">
        
        {/* Machine Telemetry Grid (All 10 Machines) */}
        <div style={{ backgroundColor: '#1e293b', padding: '18px 20px', borderRadius: '8px', border: '1px solid #334155' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
            <h2 style={{ fontSize: '17px', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Layers size={19} color="#38bdf8" /> 10-Machine Real-Time Factory Floor Telemetry
            </h2>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>M1–M5 Primary Stages | M6–M10 Parallel Aux Stations</span>
          </div>

          <div className="responsive-telemetry-grid">
            {(() => {
              // Find the bottleneck machine (highest utilization or longest queue)
              let maxUtil = -1;
              let bottleneckId = '';
              machines.forEach(m => {
                const u = schedule?.metrics?.machine_utilization?.[m.machine_id] ?? 0;
                if (u > maxUtil && u > 40) {
                  maxUtil = u;
                  bottleneckId = m.machine_id;
                }
              });

              return machines.map(m => {
                const utilVal = schedule?.metrics?.machine_utilization?.[m.machine_id] ?? 0;
                const isDown = m.status === 'DOWN' || m.status === 'MAINTENANCE';
                const actualBusy = m.total_busy_time ?? 0;
                const actualUtilPct = currentSim > 0 ? Math.min(100, Math.round((actualBusy / currentSim) * 100)) : 0;
                const isBottleneck = m.machine_id === bottleneckId;

                return (
                  <div 
                    key={m.machine_id}
                    style={{ 
                      backgroundColor: '#0f172a', 
                      padding: '10px 12px', 
                      borderRadius: '6px', 
                      border: isDown ? '1px solid #f43f5e' : isBottleneck ? '1px solid #f97316' : m.status === 'BUSY' ? '1px solid #f59e0b' : '1px solid #334155',
                      boxShadow: isBottleneck ? '0 0 10px rgba(249, 115, 22, 0.25)' : 'none',
                      position: 'relative'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <span style={{ fontWeight: 'bold', fontSize: '13px', color: '#38bdf8' }}>{m.machine_id}</span>
                        {isBottleneck && (
                          <span title="Bottleneck Machine (Highest Load)" style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', fontSize: '9px', fontWeight: 800, padding: '1px 4px', borderRadius: '3px', backgroundColor: '#7c2d12', color: '#fdba74' }}>
                            <Flame size={10} color="#f97316" /> BOTTLENECK
                          </span>
                        )}
                      </div>
                      <span style={{ 
                        fontSize: '9px', 
                        fontWeight: 'bold', 
                        padding: '2px 5px', 
                        borderRadius: '3px',
                        backgroundColor: isDown ? '#881337' : m.status === 'BUSY' ? '#78350f' : '#064e3b',
                        color: isDown ? '#fda4af' : m.status === 'BUSY' ? '#fcd34d' : '#6ee7b7'
                      }}>
                        {m.status}
                      </span>
                    </div>
                    <div style={{ fontSize: '11px', color: '#cbd5e1', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {m.name}
                    </div>
                    <div style={{ fontSize: '10px', color: '#64748b', marginTop: '2px' }}>
                      Cap: {m.capability}
                    </div>

                    {/* Utilization Progress Bar */}
                    <div style={{ marginTop: '5px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9px', color: '#94a3b8', marginBottom: '2px' }}>
                        <span>Utilization</span>
                        <strong style={{ color: utilVal > 0 ? '#38bdf8' : '#64748b' }}>{utilVal}%</strong>
                      </div>
                      <div style={{ width: '100%', height: '4px', backgroundColor: '#334155', borderRadius: '2px', overflow: 'hidden' }}>
                        <div style={{
                          width: `${Math.min(100, utilVal)}%`,
                          height: '100%',
                          backgroundColor: utilVal > 75 ? '#f97316' : utilVal > 40 ? '#38bdf8' : '#10b981',
                          borderRadius: '2px'
                        }} />
                      </div>
                    </div>

                    {/* Utilization denominator explanation */}
                    <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <span>Plan/Act: </span>
                      <strong style={{ color: utilVal > 0 ? '#38bdf8' : '#64748b' }}>
                        {utilVal}% / {actualUtilPct}%
                      </strong>
                    </div>
                    {m.status === 'BUSY' && (
                      <div style={{ marginTop: '6px', fontSize: '10px', color: '#f59e0b', backgroundColor: '#451a03', padding: '3px', borderRadius: '3px' }}>
                        Job {m.current_job_id} (rem: {m.remaining_processing_time}m)
                      </div>
                    )}
                    {isDown && (
                      <div style={{ marginTop: '6px', fontSize: '10px', color: '#fda4af', backgroundColor: '#4c0519', padding: '3px', borderRadius: '3px' }}>
                        Down (repair: {m.remaining_processing_time}m)
                      </div>
                    )}
                    <div style={{ marginTop: '6px' }}>
                      <button
                        onClick={() => toggleMachineDowntime(m)}
                        style={{
                          width: '100%',
                          fontSize: '10px',
                          padding: '3px 6px',
                          borderRadius: '4px',
                          border: 'none',
                          cursor: 'pointer',
                          fontWeight: 600,
                          backgroundColor: isDown ? '#059669' : '#334155',
                          color: isDown ? '#fff' : '#cbd5e1'
                        }}
                      >
                        {isDown ? 'Recover M/C' : 'Sim Breakdown (+20m)'}
                      </button>
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </div>

        {/* AI & Optimization Control Panel */}
        <div style={{ backgroundColor: '#1e293b', padding: '18px 20px', borderRadius: '8px', border: '1px solid #334155' }}>
          <h2 style={{ fontSize: '17px', fontWeight: 800, margin: '0 0 14px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Zap size={19} color="#eab308" /> AI Strategy Advisor &amp; Dispatch
          </h2>

          {jobs.length > 0 && recommendation && (
            <div style={{ backgroundColor: '#0f172a', padding: '12px 14px', borderRadius: '6px', border: '1px solid #ca8a04', marginBottom: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '11px', color: '#fef08a', fontWeight: 'bold' }}>ML RECOMMENDED STRATEGY:</span>
                <span style={{ fontSize: '11px', color: '#a3e635' }}>Confidence: {(recommendation.confidence * 100).toFixed(0)}%</span>
              </div>
              <div style={{ fontSize: '16px', fontWeight: 'bold', color: '#fde047', marginTop: '4px' }}>
                {recommendation.recommended_algorithm}
              </div>
              <p style={{ fontSize: '11px', color: '#cbd5e1', margin: '4px 0 10px 0' }}>
                {recommendation.reason}
              </p>
              <button
                onClick={() => {
                  const rec = recommendation.recommended_algorithm;
                  setSelectedAlgo(rec);
                  runRecalculation(rec);
                }}
                disabled={loading}
                style={{
                  width: '100%',
                  backgroundColor: '#eab308',
                  color: '#0f172a',
                  border: 'none',
                  padding: '7px 12px',
                  borderRadius: '5px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: loading ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                ⚡ Apply {recommendation.recommended_algorithm} &amp; Re-Solve
              </button>
            </div>
          )}

          <div style={{ marginBottom: '14px' }}>
            <label style={{ fontSize: '12px', color: '#94a3b8', display: 'block', marginBottom: '6px' }}>Active Scheduling Engine:</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <select 
                value={selectedAlgo} 
                onChange={(e) => setSelectedAlgo(e.target.value)}
                style={{ flex: 1, backgroundColor: '#0f172a', border: '1px solid #475569', color: '#fff', padding: '7px 10px', borderRadius: '6px', fontSize: '12px' }}
              >
                <option value="CPSAT">Google OR-Tools CP-SAT (Optimal/Exact)</option>
                <option value="GA">Genetic Algorithm - Config 4 (Adaptive Pop + FRD + LOX)</option>
                <option value="GA_CONFIG_3">Genetic Algorithm - Config 3 (FRD Selection + Shift Mut)</option>
                <option value="GA_CONFIG_2">Genetic Algorithm - Config 2 (Mirrored Pop + LOX)</option>
                <option value="GA_CONFIG_1">Genetic Algorithm - Config 1 (Baseline: Random + Roulette)</option>
                <option value="PALMER">Palmer's Heuristic Algorithm (Slope Index)</option>
                <option value="EPN">PyTorch Pointer Network (Liu et al. IEEE TASE 2024)</option>
                <option value="EDD">EDD (Earliest Due Date)</option>
                <option value="SPT">SPT (Shortest Processing Time)</option>
                <option value="CR">Critical Ratio (Slack-Aware)</option>
                <option value="AGING">Aging / Anti-Starvation Heuristic</option>
                <option value="FCFS">FCFS (First Come First Served)</option>
              </select>
              <button 
                onClick={() => runRecalculation(selectedAlgo)}
                disabled={loading}
                style={{ backgroundColor: '#38bdf8', color: '#0f172a', border: 'none', padding: '7px 14px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px' }}
              >
                {loading ? 'Solving...' : 'Re-Solve'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* TASK 4: ENHANCED DYNAMIC PRODUCTION GANTT CHART */}
      <div style={{ backgroundColor: '#1e293b', padding: '18px 20px', borderRadius: '8px', border: '1px solid #334155', marginBottom: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h2 style={{ fontSize: '17px', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <BarChart2 size={19} color="#38bdf8" /> 10-Machine Dynamic Production Gantt Schedule
            </h2>
            <span style={{ fontSize: '11px', color: '#64748b' }}>
              All machines M1–M10 displayed | Current Sim Time: <strong style={{ color: '#38bdf8' }}>{currentSim}m</strong> | Horizon: 0 to {Math.ceil(maxHorizon)}m
            </span>
          </div>

          {/* Gantt Zoom & Legend */}
          <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#0f172a', padding: '4px 8px', borderRadius: '6px', border: '1px solid #334155' }}>
              <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600 }}>Zoom:</span>
              {[
                { label: 'Auto', val: null },
                { label: '60m', val: 60 },
                { label: '120m', val: 120 },
                { label: '300m', val: 300 }
              ].map(opt => (
                <button
                  key={opt.label}
                  onClick={() => setZoomHorizon(opt.val)}
                  style={{
                    backgroundColor: zoomHorizon === opt.val ? '#0284c7' : '#1e293b',
                    color: zoomHorizon === opt.val ? '#fff' : '#94a3b8',
                    border: '1px solid #334155',
                    borderRadius: '4px',
                    padding: '2px 7px',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Gantt Legend */}
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', fontSize: '11px', color: '#94a3b8' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '10px', height: '10px', backgroundColor: '#10b981', borderRadius: '2px' }}></span> Completed
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '10px', height: '10px', backgroundColor: '#eab308', borderRadius: '2px' }}></span> Running (Sim Lock)
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '10px', height: '10px', backgroundColor: '#0284c7', borderRadius: '2px' }}></span> Planned / Planned Future
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '10px', height: '10px', backgroundColor: '#f43f5e', borderRadius: '2px' }}></span> Late / Slack Deficit
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '2px', height: '14px', backgroundColor: '#f43f5e', display: 'inline-block' }}></span> Clock Marker
              </span>
            </div>
          </div>
        </div>

        {/* Hover Task Detail Panel (fixed height prevents Gantt layout shift / hover oscillation flicker) */}
        <div style={{ 
          backgroundColor: '#0f172a', 
          padding: '8px 14px', 
          borderRadius: '6px', 
          border: hoveredTask ? '1px solid #38bdf8' : '1px dashed #334155', 
          marginBottom: '10px', 
          display: 'flex', 
          gap: '16px', 
          fontSize: '12px', 
          alignItems: 'center',
          minHeight: '38px',
          boxSizing: 'border-box'
        }}>
          {hoveredTask ? (
            <>
              <div><strong style={{ color: '#38bdf8' }}>{hoveredTask.job_id}</strong>: {hoveredTask.job_name}</div>
              <div>Op {hoveredTask.operation_sequence}: <strong style={{ color: '#cbd5e1' }}>{hoveredTask.operation_name}</strong></div>
              <div>M/C: <strong style={{ color: '#fde047' }}>{hoveredTask.machine_id}</strong></div>
              <div>Window: <strong style={{ color: '#34d399' }}>{hoveredTask.start_time}m &rarr; {hoveredTask.end_time}m</strong> ({hoveredTask.duration}m)</div>
              <div>Status: <span style={{ color: hoveredTask.is_completed ? '#34d399' : hoveredTask.is_running ? '#facc15' : '#38bdf8', fontWeight: 600 }}>
                {hoveredTask.is_completed ? 'COMPLETED (Historical)' : hoveredTask.is_running ? 'RUNNING (Locked)' : 'PLANNED FUTURE'}
              </span></div>
            </>
          ) : (
            <span style={{ color: '#64748b', fontSize: '11px', fontStyle: 'italic' }}>
              💡 Hover over any operation block in the Gantt chart below to inspect its scheduled window, assigned machine, and execution status.
            </span>
          )}
        </div>

        {/* Gantt Canvas View */}
        <div style={{ backgroundColor: '#0f172a', padding: '14px', borderRadius: '6px', overflowX: 'auto' }}>
          
          {/* Time axis scale ticks */}
          <div style={{ display: 'flex', marginBottom: '8px', paddingLeft: '140px' }}>
            {[0, 0.25, 0.5, 0.75, 1.0].map((frac, idx) => (
              <div key={idx} style={{ flex: 1, fontSize: '10px', color: '#64748b', borderLeft: '1px dashed #334155', paddingLeft: '4px' }}>
                {Math.round(frac * maxHorizon)}m
              </div>
            ))}
          </div>

          {machines.map((m) => {
            const mTasks = schedule?.tasks.filter(t => t.machine_id === m.machine_id) || [];
            const isIdle = mTasks.length === 0;

            return (
              <div key={m.machine_id} style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
                {/* Machine Label Column */}
                <div style={{ width: '140px', fontSize: '11px', color: '#cbd5e1', flexShrink: 0, paddingRight: '10px' }}>
                  <div style={{ fontWeight: 700, color: '#38bdf8' }}>{m.machine_id}</div>
                  <div style={{ fontSize: '10px', color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {m.name}
                  </div>
                </div>

                {/* Machine Timeline Bar */}
                <div style={{ flex: 1, height: '32px', backgroundColor: '#1e293b', borderRadius: '4px', position: 'relative', overflow: 'hidden' }}>
                  
                  {/* Current Sim Time Indicator Line */}
                  {currentSim > 0 && currentSim <= maxHorizon && (
                    <div 
                      title={`Current Simulation Clock: ${currentSim}m`}
                      style={{
                        position: 'absolute',
                        left: `${(currentSim / maxHorizon) * 100}%`,
                        top: 0,
                        bottom: 0,
                        width: '2px',
                        backgroundColor: '#f43f5e',
                        zIndex: 10,
                        boxShadow: '0 0 6px #f43f5e'
                      }}
                    />
                  )}

                  {/* Machine Downtime Window Block */}
                  {(m.status === 'DOWN' || m.status === 'MAINTENANCE') && m.remaining_processing_time > 0 && (
                    <div
                      title={`${m.machine_id} DOWN until ${currentSim + m.remaining_processing_time}m`}
                      style={{
                        position: 'absolute',
                        left: `${(currentSim / maxHorizon) * 100}%`,
                        width: `${Math.min(100 - (currentSim / maxHorizon) * 100, (m.remaining_processing_time / maxHorizon) * 100)}%`,
                        height: '100%',
                        backgroundColor: 'rgba(244, 63, 94, 0.28)',
                        border: '1px dashed #f43f5e',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '9px',
                        color: '#fda4af',
                        fontWeight: 700,
                        zIndex: 5
                      }}
                    >
                      DOWN ({m.remaining_processing_time}m)
                    </div>
                  )}

                  {/* Idle Machine Notice */}
                  {isIdle && (
                    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', color: '#64748b', fontStyle: 'italic' }}>
                      Idle — No operations routed to {m.machine_id} ({m.capability})
                    </div>
                  )}

                  {/* Scheduled Operation Blocks */}
                  {mTasks.map((t, idx) => {
                    const leftPct = (t.start_time / maxHorizon) * 100;
                    const widthPct = Math.max((t.duration / maxHorizon) * 100, 1.5);

                    // Color coding according to state
                    let bgColor = '#0284c7';
                    if (t.is_completed) {
                      bgColor = '#10b981';
                    } else if (t.is_running) {
                      bgColor = '#eab308';
                    } else {
                      // Check if job is at risk
                      const jMatch = jobs.find(j => j.job_id === t.job_id);
                      if (jMatch && t.end_time > jMatch.due_date) {
                        bgColor = '#f43f5e';
                      }
                    }

                    return (
                      <div 
                        key={idx}
                        onClick={() => setInspectedTask(t)}
                        onMouseEnter={() => setHoveredTask(t)}
                        onMouseLeave={() => setHoveredTask(null)}
                        title={`Click to inspect details: ${t.job_name} (${t.job_id}): ${t.operation_name}`}
                        style={{
                          position: 'absolute',
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          height: '100%',
                          backgroundColor: bgColor,
                          borderRadius: '3px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '10px',
                          fontWeight: 'bold',
                          color: '#fff',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap',
                          padding: '0 4px',
                          boxShadow: inspectedTask?.job_id === t.job_id && inspectedTask?.operation_sequence === t.operation_sequence 
                            ? '0 0 0 2px #fff, 0 0 8px #38bdf8' 
                            : 'inset 0 0 0 1px rgba(255,255,255,0.25)',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {t.job_id.replace('JOB_', '')}-Op{t.operation_sequence}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Algorithm Benchmark Comparison Matrix */}
      {jobs.length > 0 && comparison && (
        <div style={{ backgroundColor: '#1e293b', padding: '18px 20px', borderRadius: '8px', border: '1px solid #334155' }}>
          <h2 style={{ fontSize: '17px', fontWeight: 800, margin: '0 0 14px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Activity size={19} color="#10b981" /> Fair Algorithm Benchmark &amp; Performance Matrix
          </h2>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12px' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #475569', color: '#94a3b8' }}>
                <th style={{ padding: '8px 10px' }}>Algorithm</th>
                <th style={{ padding: '8px 10px' }}>Makespan (hrs)</th>
                <th style={{ padding: '8px 10px' }}>Total Tardiness (hrs)</th>
                <th style={{ padding: '8px 10px' }}>Late Jobs</th>
                <th style={{ padding: '8px 10px' }}>Avg Wait Time (hrs)</th>
                <th style={{ padding: '8px 10px' }}>Avg Machine Util</th>
                <th style={{ padding: '8px 10px' }}>Compute Latency</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(comparison).map(([name, data]: [string, any]) => (
                <tr key={name} style={{ borderBottom: '1px solid #334155', backgroundColor: name.includes('CP-SAT') ? '#0284c715' : 'transparent' }}>
                  <td style={{ padding: '8px 10px', fontWeight: 'bold', color: name.includes('CP-SAT') ? '#38bdf8' : '#cbd5e1' }}>{name}</td>
                  <td style={{ padding: '8px 10px' }}>{data.makespan}</td>
                  <td style={{ padding: '8px 10px', color: data.total_tardiness > 0 ? '#f43f5e' : '#10b981' }}>{data.total_tardiness}</td>
                  <td style={{ padding: '8px 10px' }}>{data.late_jobs_count}</td>
                  <td style={{ padding: '8px 10px' }}>{data.avg_waiting_time}</td>
                  <td style={{ padding: '8px 10px' }}>{data.avg_utilization}%</td>
                  <td style={{ padding: '8px 10px', color: '#94a3b8' }}>{data.computation_time_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

                  {/* OPERATOR TOUCHSCREEN TERMINAL MODAL (Kofjač et al. 2010 - Module 7) */}
      {showOperatorTerminal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 70, padding: '16px' }}>
          <div style={{ backgroundColor: '#0f172a', padding: '24px', borderRadius: '14px', width: '920px', maxWidth: '100%', border: '2px solid #8b5cf6', maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 20px 40px rgba(0,0,0,0.6)' }}>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', borderBottom: '1px solid #334155', paddingBottom: '14px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ backgroundColor: '#8b5cf6', color: '#fff', fontSize: '11px', fontWeight: 800, padding: '3px 8px', borderRadius: '4px' }}>TIER 2</span>
                  <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 'bold', color: '#f8fafc' }}>
                    Shop Floor Operator Touchscreen Terminal
                  </h3>
                </div>
                <span style={{ fontSize: '12px', color: '#94a3b8' }}>
                  Industrial station interface: operators tap to record real-time operation completion or log station disruptions
                </span>
              </div>
              <button 
                onClick={() => setShowOperatorTerminal(false)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '6px' }}
              >
                <X size={22} />
              </button>
            </div>

            {/* Grid of 10 Machines */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px', marginBottom: '16px' }}>
              {machines.map((m) => {
                const isBusy = m.status === 'BUSY';
                const isDown = m.status === 'DOWN' || m.status === 'MAINTENANCE';
                return (
                  <div 
                    key={m.machine_id}
                    style={{
                      backgroundColor: '#1e293b',
                      border: isDown ? '2px solid #f43f5e' : (isBusy ? '2px solid #eab308' : '1px solid #334155'),
                      borderRadius: '10px',
                      padding: '16px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between'
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '16px', fontWeight: 800, color: '#38bdf8' }}>{m.machine_id}</span>
                        <span style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '3px 7px',
                          borderRadius: '4px',
                          backgroundColor: isDown ? '#f43f5e25' : (isBusy ? '#eab30825' : '#10b98125'),
                          color: isDown ? '#f43f5e' : (isBusy ? '#eab308' : '#10b981')
                        }}>
                          {m.status}
                        </span>
                      </div>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: '#f1f5f9', marginBottom: '4px' }}>{m.name}</div>
                      <div style={{ fontSize: '11px', color: '#94a3b8', marginBottom: '12px' }}>
                        {isBusy ? `Active Job: ${m.current_job_id || 'Processing'}` : (isDown ? 'STATION HALTED (Downtime)' : 'Station Idle & Available')}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                      <button
                        onClick={() => toggleMachineDowntime(m)}
                        style={{
                          flex: 1,
                          padding: '8px 10px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          backgroundColor: isDown ? '#059669' : '#dc2626',
                          color: '#fff',
                          border: 'none',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '4px'
                        }}
                      >
                        {isDown ? 'Recover Station' : 'Log Jam / Breakdown'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ textAlign: 'center', borderTop: '1px solid #334155', paddingTop: '12px' }}>
              <button
                onClick={() => setShowOperatorTerminal(false)}
                style={{ backgroundColor: '#334155', color: '#f8fafc', border: 'none', padding: '8px 24px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
              >
                Close Touchscreen Terminal
              </button>
            </div>

          </div>
        </div>
      )}

      {/* EXCEL UPLOAD FORMAT GUIDE & TEMPLATE MODAL */}
      {showUploadGuide && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 65, padding: '16px' }}>
          <div style={{ backgroundColor: '#1e293b', padding: '24px', borderRadius: '12px', width: '740px', maxWidth: '100%', border: '1px solid #38bdf8', maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 10px 30px rgba(0,0,0,0.5)' }}>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid #334155', paddingBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Upload size={22} style={{ color: '#38bdf8' }} />
                <div>
                  <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 'bold', color: '#f8fafc' }}>
                    Excel & CSV Spreadsheet Upload Guide
                  </h3>
                  <span style={{ fontSize: '12px', color: '#94a3b8' }}>
                    Follow this exact structure so the scheduler automatically parses all job sequences and due dates
                  </span>
                </div>
              </div>
              <button 
                onClick={() => setShowUploadGuide(false)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Visual Preview of Expected Excel Format */}
            <div style={{ marginBottom: '16px', backgroundColor: '#0f172a', padding: '16px', borderRadius: '8px', border: '1px solid #334155' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 700, color: '#38bdf8' }}>
                  Standard Format Preview (Excel .xlsx / .csv):
                </span>
                <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                  Optional title row on row 1 is fully supported
                </span>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'center' }}>
                  <thead>
                    <tr style={{ backgroundColor: '#1e3a5f', color: '#7dd3fc' }}>
                      <th style={{ padding: '8px 12px', border: '1px solid #334155' }}>JOB</th>
                      <th style={{ padding: '8px 12px', border: '1px solid #334155' }}>M1 (hrs)</th>
                      <th style={{ padding: '8px 12px', border: '1px solid #334155' }}>M2 (hrs)</th>
                      <th style={{ padding: '8px 12px', border: '1px solid #334155' }}>M3 (hrs)</th>
                      <th style={{ padding: '8px 12px', border: '1px solid #334155' }}>M4 (hrs)</th>
                      <th style={{ padding: '8px 12px', border: '1px solid #334155' }}>M5 (hrs)</th>
                      <th style={{ padding: '8px 12px', border: '1px solid #334155', backgroundColor: '#3b2063', color: '#c084fc' }}>DD (Due Date)</th>
                    </tr>
                  </thead>
                  <tbody style={{ color: '#e2e8f0' }}>
                    <tr style={{ borderBottom: '1px solid #1e293b' }}>
                      <td style={{ padding: '6px 10px', fontWeight: 700, color: '#38bdf8', border: '1px solid #334155' }}>J1</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>8</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>4</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>4</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>24</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>6</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155', color: '#c084fc', fontWeight: 600 }}>116</td>
                    </tr>
                    <tr style={{ backgroundColor: '#131e33', borderBottom: '1px solid #1e293b' }}>
                      <td style={{ padding: '6px 10px', fontWeight: 700, color: '#38bdf8', border: '1px solid #334155' }}>J2</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>5</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>6</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>7</td>
                      <td style={{ padding: '6px 10px', color: '#64748b', fontStyle: 'italic', border: '1px solid #334155' }}>(blank)</td>
                      <td style={{ padding: '6px 10px', color: '#64748b', fontStyle: 'italic', border: '1px solid #334155' }}>(blank)</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155', color: '#c084fc', fontWeight: 600 }}>110</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #1e293b' }}>
                      <td style={{ padding: '6px 10px', fontWeight: 700, color: '#38bdf8', border: '1px solid #334155' }}>J3</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>6</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>2</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>4</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>24</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155' }}>2</td>
                      <td style={{ padding: '6px 10px', border: '1px solid #334155', color: '#c084fc', fontWeight: 600 }}>120</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Quick Guidelines */}
            <div style={{ backgroundColor: '#0f172a', padding: '14px', borderRadius: '8px', border: '1px solid #334155', marginBottom: '18px', fontSize: '12px', color: '#cbd5e1' }}>
              <div style={{ fontWeight: 600, color: '#38bdf8', marginBottom: '6px' }}>Format Rules:</div>
              <ul style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <li><strong>JOB:</strong> The job identification code (e.g. J1, J2, J3 or 1, 2, 3).</li>
                <li><strong>M1 to M5 (or M1..M10):</strong> Duration in hours on each machine in order. If a job only uses 3 machines, leave M4 and M5 blank or enter <code>-</code>.</li>
                <li><strong>DD:</strong> Due Date deadline in hours (e.g. 116 means deadline at simulation hour 116).</li>
                <li>Supported file types: <strong>.xlsx</strong>, <strong>.xls</strong>, or <strong>.csv</strong>.</li>
              </ul>
            </div>

            {/* Actions: Download Template & Direct Upload */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'space-between', alignItems: 'center', paddingTop: '12px', borderTop: '1px solid #334155' }}>
              <a 
                href={`${API_BASE}/jobs/template/download`}
                download="job_scheduling_template.xlsx"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: '#334155', color: '#38bdf8', border: '1px solid #475569', padding: '9px 16px', borderRadius: '6px', fontSize: '13px', fontWeight: 600, textDecoration: 'none', cursor: 'pointer' }}
              >
                <Download size={15} /> Download Sample Excel Template (.xlsx)
              </a>

              <label 
                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', backgroundColor: '#0284c7', color: '#fff', padding: '9px 18px', borderRadius: '6px', fontSize: '13px', fontWeight: 700, cursor: fileUploading ? 'not-allowed' : 'pointer', boxShadow: '0 4px 6px rgba(2,132,199,0.3)' }}
              >
                <Upload size={16} /> {fileUploading ? 'Uploading & Parsing...' : 'Select File & Upload Now'}
                <input 
                  type="file" 
                  accept=".xlsx,.xls,.csv" 
                  onChange={async (e) => {
                    await handleFileUpload(e);
                    setShowUploadGuide(false);
                  }} 
                  disabled={fileUploading} 
                  style={{ display: 'none' }} 
                />
              </label>
            </div>

          </div>
        </div>
      )}

      {/* TASK 1: REDESIGNED FLEXIBLE DYNAMIC JOB REGISTRATION MODAL */}
      {showAddJob && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' }}>
          <div style={{ backgroundColor: '#1e293b', padding: '24px', borderRadius: '12px', width: '680px', maxWidth: '100%', border: '1px solid #475569', maxHeight: '92vh', overflowY: 'auto' }}>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid #334155', paddingBottom: '10px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 'bold', color: '#38bdf8' }}>
                  Register Dynamic Manufacturing Job
                </h3>
                <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                  Configure arbitrary valid operation routes across eligible machines M1–M10
                </span>
              </div>
              <button 
                onClick={() => setShowAddJob(false)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleCreateJob}>
              {/* Job Identification */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                <div>
                  <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>Job ID *</label>
                  <input 
                    type="text" 
                    value={newJob.job_id} 
                    onChange={e => setNewJob({...newJob, job_id: e.target.value})}
                    style={{ width: '100%', padding: '8px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                    required 
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>Product / Job Name *</label>
                  <input 
                    type="text" 
                    placeholder="e.g. Turbine Impeller Rotor"
                    value={newJob.name} 
                    onChange={e => setNewJob({...newJob, name: e.target.value})}
                    style={{ width: '100%', padding: '8px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                    required 
                  />
                </div>
              </div>

              {/* Product Type & Due Date (Auto-Calculated Priority) */}
              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: '12px', marginBottom: '16px' }}>
                <div>
                  <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>Product Type</label>
                  <input 
                    type="text" 
                    value={newJob.product_type} 
                    onChange={e => setNewJob({...newJob, product_type: e.target.value})}
                    style={{ width: '100%', padding: '8px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>Due Date / Due Time (hrs) *</label>
                  <input 
                    type="number" 
                    min={1}
                    value={newJob.due_date} 
                    onChange={e => setNewJob({...newJob, due_date: parseFloat(e.target.value) || 0})}
                    style={{ width: '100%', padding: '8px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                    required 
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>Priority Level</label>
                  <div style={{ width: '100%', padding: '8px 10px', backgroundColor: '#0f172a', border: '1px solid #0284c7', color: '#38bdf8', borderRadius: '4px', fontSize: '11px', fontWeight: 600, boxSizing: 'border-box' }}>
                    Auto-Determined by Due Date Slack
                  </div>
                </div>
              </div>

              {/* Dynamic Operations List */}
              <div style={{ marginBottom: '18px', backgroundColor: '#0f172a', padding: '14px', borderRadius: '8px', border: '1px solid #334155' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <div>
                    <span style={{ fontSize: '13px', fontWeight: 700, color: '#f8fafc' }}>
                      Operation Routing Sequence
                    </span>
                    <span style={{ fontSize: '11px', color: '#94a3b8', display: 'block' }}>
                      Arbitrary machine routes supported. Machines M1–M10 are populated from the backend.
                    </span>
                  </div>
                  <button 
                    type="button" 
                    onClick={handleAddOperation}
                    style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: '#2563eb', color: '#fff', border: 'none', padding: '5px 10px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}
                  >
                    <Plus size={13} /> Add Operation
                  </button>
                </div>

                {newJob.operations.map((op, idx) => (
                  <div key={idx} style={{ marginBottom: '10px', backgroundColor: '#1e293b', padding: '10px', borderRadius: '6px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '28px 1fr 1.6fr 90px 32px', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                      {/* Seq */}
                      <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#38bdf8', textAlign: 'center' }}>
                        #{op.sequence}
                      </span>

                      {/* Op Name */}
                      <input 
                        type="text"
                        placeholder="Operation name"
                        value={op.name}
                        onChange={e => {
                          const updated = [...newJob.operations];
                          updated[idx].name = e.target.value;
                          setNewJob({...newJob, operations: updated});
                        }}
                        style={{ padding: '6px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '11px' }}
                        required
                      />

                      {/* Primary Machine Selector from Backend M1–M10 */}
                      <select 
                        value={op.machine_id}
                        onChange={e => {
                          const chosenMid = e.target.value;
                          const mObj = machines.find(m => m.machine_id === chosenMid);
                          const updated = [...newJob.operations];
                          updated[idx].machine_id = chosenMid;
                          // If current primary was in alternatives, remove it
                          updated[idx].alternative_machines = (updated[idx].alternative_machines || []).filter(m => m !== chosenMid);
                          if (mObj && (!updated[idx].name || updated[idx].name.startsWith('Stage') || updated[idx].name.includes('Making') || updated[idx].name.includes('Casting'))) {
                            updated[idx].name = mObj.capability;
                          }
                          setNewJob({...newJob, operations: updated});
                        }}
                        style={{ padding: '6px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#cbd5e1', borderRadius: '4px', fontSize: '11px' }}
                      >
                        {machines.map(m => (
                          <option key={m.machine_id} value={m.machine_id}>
                            Primary: {m.machine_id} - {m.name} ({m.capability})
                          </option>
                        ))}
                      </select>

                      {/* Duration Input - initialized to 0, user must fill > 0 */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <input 
                          type="number"
                          min="1"
                          step="1"
                          placeholder="dur > 0"
                          value={op.duration === 0 ? '' : op.duration}
                          onChange={e => {
                            const val = parseFloat(e.target.value);
                            const updated = [...newJob.operations];
                            updated[idx].duration = isNaN(val) ? 0 : val;
                            setNewJob({...newJob, operations: updated});
                          }}
                          style={{ 
                            width: '56px', 
                            padding: '6px 4px', 
                            backgroundColor: '#0f172a', 
                            border: op.duration <= 0 ? '1px solid #f43f5e' : '1px solid #334155', 
                            color: '#fff', 
                            borderRadius: '4px', 
                            fontSize: '11px',
                            textAlign: 'center'
                          }}
                          required
                        />
                        <span style={{ fontSize: '10px', color: '#64748b' }}>hrs</span>
                      </div>

                      {/* Remove Op */}
                      <button 
                        type="button" 
                        onClick={() => handleRemoveOperation(idx)}
                        disabled={newJob.operations.length <= 1}
                        style={{ background: 'none', border: 'none', color: newJob.operations.length <= 1 ? '#475569' : '#f43f5e', cursor: newJob.operations.length <= 1 ? 'not-allowed' : 'pointer', padding: '4px' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    {/* Alternative Machine Multi-Select Pills */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', paddingLeft: '36px', fontSize: '11px' }}>
                      <span style={{ color: '#94a3b8', fontSize: '10px', fontWeight: 600 }}>Alternative Machines:</span>
                      {machines.filter(m => m.machine_id !== op.machine_id).map(m => {
                        const isSelected = (op.alternative_machines || []).includes(m.machine_id);
                        return (
                          <button
                            key={m.machine_id}
                            type="button"
                            onClick={() => {
                              const updated = [...newJob.operations];
                              const currentAlts = updated[idx].alternative_machines || [];
                              if (isSelected) {
                                updated[idx].alternative_machines = currentAlts.filter(alt => alt !== m.machine_id);
                              } else {
                                updated[idx].alternative_machines = [...currentAlts, m.machine_id];
                              }
                              setNewJob({...newJob, operations: updated});
                            }}
                            title={`${m.name} (${m.capability})`}
                            style={{
                              padding: '2px 7px',
                              borderRadius: '4px',
                              border: isSelected ? '1px solid #38bdf8' : '1px solid #334155',
                              backgroundColor: isSelected ? 'rgba(56, 189, 248, 0.2)' : '#0f172a',
                              color: isSelected ? '#38bdf8' : '#64748b',
                              fontSize: '10px',
                              cursor: 'pointer',
                              fontWeight: isSelected ? 700 : 400
                            }}
                          >
                            {isSelected ? `✓ ${m.machine_id}` : `+ ${m.machine_id}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Form Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button 
                  type="button" 
                  onClick={() => setShowAddJob(false)}
                  style={{ backgroundColor: '#475569', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px' }}
                >
                  Cancel
                </button>
                <button 
                  type="submit" 
                  style={{ backgroundColor: '#059669', color: '#fff', border: 'none', padding: '8px 18px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}
                >
                  Register Job &amp; Re-Optimize
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Feature 8: Click-to-Inspect Gantt Operation Modal */}
      {inspectedTask && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
          <div style={{ backgroundColor: '#1e293b', border: '1px solid #38bdf8', borderRadius: '10px', width: '100%', maxWidth: '520px', padding: '22px', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', borderBottom: '1px solid #334155', paddingBottom: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <BarChart2 size={20} color="#38bdf8" />
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>Operation Execution Inspector</h3>
              </div>
              <button 
                onClick={() => setInspectedTask(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', fontSize: '12px', marginBottom: '16px' }}>
              <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', border: '1px solid #334155' }}>
                <span style={{ color: '#94a3b8', fontSize: '11px', display: 'block' }}>Job Identifier</span>
                <strong style={{ color: '#38bdf8', fontSize: '14px' }}>{inspectedTask.job_id}</strong>
                <div style={{ fontSize: '11px', color: '#cbd5e1' }}>{inspectedTask.job_name}</div>
              </div>
              <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', border: '1px solid #334155' }}>
                <span style={{ color: '#94a3b8', fontSize: '11px', display: 'block' }}>Operation Stage</span>
                <strong style={{ color: '#fde047', fontSize: '14px' }}>Stage #{inspectedTask.operation_sequence}</strong>
                <div style={{ fontSize: '11px', color: '#cbd5e1' }}>{inspectedTask.operation_name}</div>
              </div>
              <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', border: '1px solid #334155' }}>
                <span style={{ color: '#94a3b8', fontSize: '11px', display: 'block' }}>Assigned Machine</span>
                <strong style={{ color: '#34d399', fontSize: '14px' }}>{inspectedTask.machine_id}</strong>
                <div style={{ fontSize: '11px', color: '#cbd5e1' }}>
                  {machines.find(m => m.machine_id === inspectedTask.machine_id)?.name || 'Work Center'}
                </div>
              </div>
              <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', border: '1px solid #334155' }}>
                <span style={{ color: '#94a3b8', fontSize: '11px', display: 'block' }}>Time Window</span>
                <strong style={{ color: '#fff', fontSize: '14px' }}>{inspectedTask.start_time}m &rarr; {inspectedTask.end_time}m</strong>
                <div style={{ fontSize: '11px', color: '#cbd5e1' }}>Duration: {inspectedTask.duration} mins</div>
              </div>
            </div>

            {/* Execution status indicator */}
            <div style={{ backgroundColor: '#0f172a', padding: '10px 14px', borderRadius: '6px', border: '1px solid #334155', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', color: '#94a3b8' }}>Physical Execution State:</span>
              <span style={{
                fontSize: '11px',
                fontWeight: 700,
                padding: '3px 8px',
                borderRadius: '4px',
                backgroundColor: inspectedTask.is_completed ? 'rgba(16, 185, 129, 0.2)' : inspectedTask.is_running ? 'rgba(234, 179, 8, 0.2)' : 'rgba(56, 189, 248, 0.2)',
                color: inspectedTask.is_completed ? '#34d399' : inspectedTask.is_running ? '#facc15' : '#38bdf8'
              }}>
                {inspectedTask.is_completed ? '✓ Completed (Historical Locked)' : inspectedTask.is_running ? '⚡ Running on Machine (Locked)' : '📅 Planned Future (Active Schedule)'}
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setInspectedTask(null)}
                style={{ backgroundColor: '#2563eb', color: '#fff', border: 'none', padding: '7px 16px', borderRadius: '6px', fontWeight: 600, fontSize: '12px', cursor: 'pointer' }}
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Feature 3: Live Slide-in Toast Event Notifications (Bottom Right) */}
      <div style={{ position: 'fixed', bottom: '20px', right: '20px', display: 'flex', flexDirection: 'column', gap: '8px', zIndex: 999, maxWidth: '380px' }}>
        {toastEvents.map(toast => (
          <div 
            key={toast.id}
            style={{
              backgroundColor: '#1e293b',
              borderLeft: '4px solid #38bdf8',
              borderTop: '1px solid #334155',
              borderRight: '1px solid #334155',
              borderBottom: '1px solid #334155',
              boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.5)',
              padding: '10px 14px',
              borderRadius: '6px',
              color: '#f8fafc',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              animation: 'slideIn 0.2s ease-out'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Activity size={15} color="#38bdf8" />
              <span>{toast.text}</span>
            </div>
            <span style={{ fontSize: '10px', color: '#64748b', flexShrink: 0 }}>{toast.time}</span>
          </div>
        ))}
      </div>

      {/* Edit Job Modal */}
      {editingJob && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}>
          <div style={{ backgroundColor: '#1e293b', border: '1px solid #475569', borderRadius: '10px', width: '90%', maxWidth: '650px', maxHeight: '90vh', overflowY: 'auto', padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Edit3 size={18} color="#38bdf8" /> Edit Job Details: {editingJob.job_id}
              </h3>
              <button onClick={() => setEditingJob(null)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleUpdateJob}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                <div>
                  <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>Job / Product Name</label>
                  <input 
                    type="text" 
                    value={editingJob.name} 
                    onChange={e => setEditingJob({ ...editingJob, name: e.target.value })}
                    style={{ width: '100%', padding: '8px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                    required 
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>Due Date / Due Time (hrs)</label>
                  <input 
                    type="number" 
                    value={editingJob.due_date ?? ''} 
                    onChange={e => setEditingJob({ ...editingJob, due_date: e.target.value ? parseFloat(e.target.value) : null })}
                    style={{ width: '100%', padding: '8px', backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                    required 
                  />
                </div>
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '6px' }}>Operations & Machine Durations (hrs):</label>
                {editingJob.operations.map((op: any, idx: number) => (
                  <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px', backgroundColor: '#0f172a', padding: '8px', borderRadius: '6px' }}>
                    <span style={{ fontSize: '12px', color: '#38bdf8', minWidth: '40px' }}>Seq {op.sequence}:</span>
                    <input 
                      type="text" 
                      value={op.name}
                      onChange={e => {
                        const updated = [...editingJob.operations];
                        updated[idx].name = e.target.value;
                        setEditingJob({ ...editingJob, operations: updated });
                      }}
                      placeholder="Stage Name"
                      style={{ flex: 1, padding: '6px', backgroundColor: '#1e293b', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '11px' }}
                    />
                    <select 
                      value={op.machine_id}
                      onChange={e => {
                        const updated = [...editingJob.operations];
                        updated[idx].machine_id = e.target.value;
                        setEditingJob({ ...editingJob, operations: updated });
                      }}
                      style={{ padding: '6px', backgroundColor: '#1e293b', border: '1px solid #334155', color: '#cbd5e1', borderRadius: '4px', fontSize: '11px' }}
                    >
                      {machines.map(m => (
                        <option key={m.machine_id} value={m.machine_id}>{m.machine_id} - {m.name}</option>
                      ))}
                    </select>
                    <input 
                      type="number" 
                      value={op.duration}
                      onChange={e => {
                        const updated = [...editingJob.operations];
                        updated[idx].duration = parseFloat(e.target.value) || 0;
                        setEditingJob({ ...editingJob, operations: updated });
                      }}
                      style={{ width: '60px', padding: '6px', backgroundColor: '#1e293b', border: '1px solid #334155', color: '#fff', borderRadius: '4px', fontSize: '11px', textAlign: 'center' }}
                      min="1"
                    />
                    <span style={{ fontSize: '11px', color: '#64748b' }}>hrs</span>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
                <button type="button" onClick={() => setEditingJob(null)} style={{ padding: '8px 16px', backgroundColor: '#475569', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12px' }}>
                  Cancel
                </button>
                <button type="submit" disabled={loading} style={{ padding: '8px 18px', backgroundColor: '#38bdf8', color: '#0f172a', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px' }}>
                  {loading ? 'Saving...' : 'Save & Re-Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Interactive System Guide / Feature Walkthrough Modal */}
      {showTour && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: '20px' }}>
          <div style={{ backgroundColor: '#1e293b', border: '1px solid #38bdf8', borderRadius: '12px', width: '100%', maxWidth: '580px', padding: '24px', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)' }}>
            
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid #334155', paddingBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Zap size={20} color="#38bdf8" />
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800 }}>
                  System Walkthrough ({tourStep + 1} of 5)
                </h3>
              </div>
              <button 
                onClick={() => setShowTour(false)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Tour Steps Content */}
            {tourStep === 0 && (
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#38bdf8', marginBottom: '8px' }}>
                  1. 10-Machine Production Floor &amp; Bottleneck Detection
                </div>
                <p style={{ fontSize: '13px', color: '#cbd5e1', lineHeight: '155%', marginBottom: '12px' }}>
                  The factory consists of 10 physical machines (M1–M5 primary production stages, M6–M10 parallel auxiliary stations).
                  Each card shows live status (IDLE, BUSY, DOWN), remaining duration, and real-time utilization progress bars.
                  The machine with the highest congestion is automatically flagged with an orange <strong>🔥 BOTTLENECK</strong> badge.
                </p>
                <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', fontSize: '12px', color: '#94a3b8' }}>
                  💡 <em>You can click <strong>"Sim Breakdown (+20m)"</strong> on any machine to test dynamic machine failure!</em>
                </div>
              </div>
            )}

            {tourStep === 1 && (
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#38bdf8', marginBottom: '8px' }}>
                  2. Dynamic Flexible Job Registration
                </div>
                <p style={{ fontSize: '13px', color: '#cbd5e1', lineHeight: '155%', marginBottom: '12px' }}>
                  Click <strong>"+ Add Dynamic Job"</strong> to inject brand new custom customer orders with custom due dates, operation routings, and priority weights (P5 Critical to P1 Routine).
                  The flexible scheduler automatically checks eligible alternative machines to prevent idle waiting gaps.
                </p>
                <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', fontSize: '12px', color: '#94a3b8' }}>
                  💡 <em>If someone enters a wrong job by mistake, click the <strong>Trash icon</strong> on any queued job to remove it cleanly.</em>
                </div>
              </div>
            )}

            {tourStep === 2 && (
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#38bdf8', marginBottom: '8px' }}>
                  3. Virtual Clock &amp; Auto-Play Simulation
                </div>
                <p style={{ fontSize: '13px', color: '#cbd5e1', lineHeight: '155%', marginBottom: '12px' }}>
                  Use the <strong>+5 hrs, +15 min, +30 min, and +60 min</strong> buttons to advance virtual production time.
                  As time advances, running operations complete, finished machines turn back to IDLE, and next stages automatically dispatch.
                  Or click <strong>"Auto Play" (1x, 2x, 5x)</strong> to watch the entire factory run live hands-free!
                </p>
                <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', fontSize: '12px', color: '#94a3b8' }}>
                  💡 <em>Live slide-in notifications appear in the bottom-right corner whenever operations finish.</em>
                </div>
              </div>
            )}

            {tourStep === 3 && (
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#38bdf8', marginBottom: '8px' }}>
                  4. Interactive Dynamic Production Gantt Chart
                </div>
                <p style={{ fontSize: '13px', color: '#cbd5e1', lineHeight: '155%', marginBottom: '12px' }}>
                  The Gantt chart displays all 10 machines across the production horizon.
                  Operations are color-coded: <strong style={{ color: '#10b981' }}>Green (Completed)</strong>, <strong style={{ color: '#eab308' }}>Yellow (Running Locked)</strong>, <strong style={{ color: '#0284c7' }}>Blue (Planned Future)</strong>, and <strong style={{ color: '#f43f5e' }}>Red (At-Risk Lateness)</strong>.
                  Use the <strong>Zoom buttons (Auto, 60m, 120m, 300m)</strong> to magnify short operations, and <strong>click any block</strong> to inspect complete operation metadata!
                </p>
              </div>
            )}

            {tourStep === 4 && (
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#38bdf8', marginBottom: '8px' }}>
                  5. AI Strategy Advisor &amp; Benchmark Matrix
                </div>
                <p style={{ fontSize: '13px', color: '#cbd5e1', lineHeight: '155%', marginBottom: '12px' }}>
                  The <strong>AI Strategy Advisor</strong> monitors factory congestion and recommends the optimal dispatching rule (SPT, EDD, CR, AGING, or CP-SAT).
                  Click <strong>"⚡ Apply Recommendation"</strong> to re-solve in 1 click!
                  The Fair Benchmark Matrix live-compares all 6 algorithms side-by-side on Makespan, Tardiness, Late Jobs, and Latency.
                </p>
                <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', fontSize: '12px', color: '#94a3b8' }}>
                  💡 <em>Click <strong>"Export CSV"</strong> anytime to download the active schedule for reports and evaluation.</em>
                </div>
              </div>
            )}

            {/* Step Controls */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '20px', borderTop: '1px solid #334155', paddingTop: '14px' }}>
              <div style={{ display: 'flex', gap: '4px' }}>
                {[0, 1, 2, 3, 4].map(idx => (
                  <div 
                    key={idx}
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      backgroundColor: tourStep === idx ? '#38bdf8' : '#334155',
                      cursor: 'pointer'
                    }}
                    onClick={() => setTourStep(idx)}
                  />
                ))}
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                {tourStep > 0 && (
                  <button
                    onClick={() => setTourStep(prev => prev - 1)}
                    style={{ backgroundColor: '#334155', color: '#cbd5e1', border: 'none', padding: '6px 14px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}
                  >
                    Back
                  </button>
                )}
                {tourStep < 4 ? (
                  <button
                    onClick={() => setTourStep(prev => prev + 1)}
                    style={{ backgroundColor: '#2563eb', color: '#fff', border: 'none', padding: '6px 16px', borderRadius: '6px', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}
                  >
                    Next &rarr;
                  </button>
                ) : (
                  <button
                    onClick={() => setShowTour(false)}
                    style={{ backgroundColor: '#059669', color: '#fff', border: 'none', padding: '6px 16px', borderRadius: '6px', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}
                  >
                    Got It! (Finish)
                  </button>
                )}
              </div>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}
