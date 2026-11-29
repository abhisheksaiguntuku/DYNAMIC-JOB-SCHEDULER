import random
import numpy as np
from typing import List, Dict, Tuple, Any
from sklearn.ensemble import RandomForestClassifier
from app.schemas.models import Job, Machine
from app.scheduling.heuristics import DispatchHeuristicScheduler
from app.optimization.cpsat_solver import CPSATSchedulingOptimizer

class MLStrategyRecommender:
    """
    Supervised Machine Learning Model for Intelligent Scheduling Strategy Selection.
    Extracts 9 state features from current shop floor and predicts the best algorithm
    (e.g., CP-SAT, PALMER, EDD, SPT, CR, AGING, FCFS) that completes jobs fastest
    with minimal tardiness.
    """
    def __init__(self):
        self.model = RandomForestClassifier(n_estimators=80, random_state=42)
        self.is_trained = False
        self.feature_names = [
            "num_jobs",
            "num_operations",
            "avg_job_slack",
            "min_job_slack",
            "urgent_jobs_ratio",
            "utilization_estimate",
            "arrival_dispersion",
            "workload_variance",
            "is_flow_shop_sequence"
        ]

    def _is_flow_shop(self, jobs: List[Job]) -> float:
        """Determines if the workload exhibits uniform flow-shop routing (e.g. M1 -> M2 -> M3...)."""
        if not jobs:
            return 0.0
        flow_shop_jobs = 0
        for j in jobs:
            m_indices = []
            for op in j.operations:
                m_str = op.assigned_machine_id or op.machine_id
                digits = "".join(ch for ch in m_str if ch.isdigit())
                if digits:
                    m_indices.append(int(digits))
            if len(m_indices) > 1 and m_indices == sorted(m_indices):
                flow_shop_jobs += 1
        return float(flow_shop_jobs / len(jobs))

    def extract_features(self, jobs: List[Job], machines: List[Machine], current_time: float) -> np.ndarray:
        if not jobs:
            return np.zeros((1, len(self.feature_names)))

        total_ops = sum(len(j.operations) for j in jobs)
        slacks = []
        urgent_count = 0
        total_work = 0.0
        
        for j in jobs:
            rem_duration = sum(op.duration for op in j.operations)
            total_work += rem_duration
            time_left = (j.due_date if j.due_date is not None else 1000.0) - current_time
            slack = time_left - rem_duration
            slacks.append(slack)
            if slack <= 30.0:
                urgent_count += 1
                
        avg_slack = float(np.mean(slacks)) if slacks else 0.0
        min_slack = float(np.min(slacks)) if slacks else 0.0
        urgent_ratio = urgent_count / len(jobs) if jobs else 0.0
        
        # Approximate utilization workload across machines
        work_per_machine = {m.machine_id: 0.0 for m in machines}
        for j in jobs:
            for op in j.operations:
                target_m = op.assigned_machine_id or op.machine_id
                if target_m in work_per_machine:
                    work_per_machine[target_m] += op.duration
        work_vals = list(work_per_machine.values())
        work_var = float(np.var(work_vals)) if work_vals else 0.0
        util_est = total_work / (len(machines) * 200.0) if machines else 0.0
        
        arrivals = [j.arrival_time for j in jobs]
        arr_disp = float(np.std(arrivals)) if arrivals else 0.0
        flow_shop_ratio = self._is_flow_shop(jobs)
        
        features = np.array([
            len(jobs),
            total_ops,
            avg_slack,
            min_slack,
            urgent_ratio,
            util_est,
            arr_disp,
            work_var,
            flow_shop_ratio
        ]).reshape(1, -1)
        
        return features

    def train_on_simulated_scenarios(self, base_jobs: List[Job], machines: List[Machine]):
        """Generates synthetic shop floor conditions to train classifier."""
        if not base_jobs or len(base_jobs) < 1:
            return

        X_train = []
        y_train = []
        candidate_rules = ["CPSAT", "GA", "PALMER", "SPT", "EDD", "CR", "AGING", "FCFS"]
        min_sample = min(3, len(base_jobs))
        
        for scenario_idx in range(50):
            sample_size = random.randint(min_sample, len(base_jobs))
            sub_jobs = random.sample(base_jobs, sample_size)
            
            # Clean operations state and perturb arrival and due date
            perturbed_jobs = []
            for j in sub_jobs:
                j_copy = j.model_copy(deep=True)
                j_copy.status = "PENDING"
                for op in j_copy.operations:
                    op.status = "PENDING"
                    op.start_time = None
                    op.end_time = None
                j_copy.arrival_time = random.uniform(0.0, 30.0)
                base_due = j_copy.due_date if j_copy.due_date and j_copy.due_date > 0 else 120.0
                j_copy.due_date = max(j_copy.arrival_time + 60.0, base_due + random.uniform(-30.0, 40.0))
                perturbed_jobs.append(j_copy)
                
            features = self.extract_features(perturbed_jobs, machines, current_time=0.0)[0]
            
            # Evaluate heuristics
            best_rule = "PALMER" if self._is_flow_shop(perturbed_jobs) > 0.5 else "EDD"
            best_cost = float('inf')
            
            for r in ["FCFS", "SPT", "EDD", "CR", "AGING", "PALMER"]:
                try:
                    res = DispatchHeuristicScheduler.schedule(perturbed_jobs, machines, current_time=0.0, rule=r)
                    # Objective: prioritize makespan (completion speed) + tardiness penalty
                    cost = res.metrics.makespan + (1.5 * res.metrics.total_tardiness)
                    if cost < best_cost:
                        best_cost = cost
                        best_rule = r
                except Exception:
                    continue
            
            # Fast evaluate CPSAT solver
            try:
                cpsat_res = CPSATSchedulingOptimizer.optimize(perturbed_jobs, machines, current_time=0.0, time_limit_seconds=0.2)
                cost_cp = cpsat_res.metrics.makespan + (1.5 * cpsat_res.metrics.total_tardiness)
                if cost_cp < best_cost:
                    best_cost = cost_cp
                    best_rule = "CPSAT"
            except Exception:
                pass

            # Fast evaluate GA metaheuristic
            try:
                from app.optimization.genetic_algorithm import GeneticAlgorithmScheduler
                ga_res = GeneticAlgorithmScheduler.schedule(perturbed_jobs, machines, current_time=0.0, population_size=20, max_generations=12)
                cost_ga = ga_res.metrics.makespan + (1.5 * ga_res.metrics.total_tardiness)
                if cost_ga < best_cost:
                    best_cost = cost_ga
                    best_rule = "GA"
            except Exception:
                pass
                    
            X_train.append(features)
            y_train.append(best_rule)
            
        self.model.fit(np.array(X_train), y_train)
        self.is_trained = True

    def recommend(self, jobs: List[Job], machines: List[Machine], current_time: float) -> Dict[str, Any]:
        # Clean jobs copy to evaluate
        clean_jobs = []
        for j in jobs:
            j_copy = j.model_copy(deep=True)
            clean_jobs.append(j_copy)
            
        flow_shop_ratio = self._is_flow_shop(clean_jobs)

        if not self.is_trained:
            if flow_shop_ratio > 0.5:
                return {
                    "recommended_algorithm": "CPSAT",
                    "confidence": 0.94,
                    "reason": "Flow-shop multi-stage sequential routing detected. Exact CP-SAT optimizer delivers the fastest completion (lowest makespan)."
                }
            return {
                "recommended_algorithm": "EDD",
                "confidence": 0.85,
                "reason": "Default heuristic prioritizing approaching due dates."
            }
            
        features = self.extract_features(clean_jobs, machines, current_time)
        pred = str(self.model.predict(features)[0])
        probs = self.model.predict_proba(features)[0]
        confidence = float(np.max(probs))

        # Specialized explanation logic based on predicted algorithm
        if pred == "GA":
            reason = "Complex multi-job combinatorial space detected. Genetic Algorithm (GA) metaheuristic recommended for multi-objective makespan & tardiness minimization."
        elif pred in ("CPSAT", "PALMER"):
            reason = f"Multi-stage flow-shop pipeline detected ({int(flow_shop_ratio*100)}% sequential alignment). Recommends '{pred}' for the fastest makespan and zero stage starvation."
        elif pred == "SPT":
            reason = "High queue congestion detected. Shortest Processing Time (SPT) maximizes shop floor throughput and clears short jobs earliest."
        elif pred in ("EDD", "CR"):
            reason = "Tight deadline slacks detected. Recommends due-date aware dispatching to avoid customer penalties."
        else:
            reason = f"Predicted best strategy '{pred}' based on job urgency and workload features."
        
        return {
            "recommended_algorithm": pred,
            "confidence": round(confidence, 3),
            "reason": reason
        }
