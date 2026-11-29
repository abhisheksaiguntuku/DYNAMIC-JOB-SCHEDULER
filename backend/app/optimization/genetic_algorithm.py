import time
import random
import uuid
from typing import List, Dict, Tuple, Optional, Any
from app.schemas.models import Job, Machine, ScheduledTask, ScheduleResult, OperationStatus, MachineStatus
from app.scheduling.validator import ScheduleValidator


class GeneticAlgorithmScheduler:
    """
    Genetic Algorithm (GA) Metaheuristic Optimizer for Job Shop Scheduling.
    Implements the 4 distinct configurations from Kofjač, Knaflič, & Kljajić (2010):
    
    1. Config 1 (Baseline):
       - Random population (N=35), Roulette selection, 80% CUT crossover, EX mutation.
    2. Config 2 (Mirroring):
       - Mirrored initial population (N=50), Roulette selection, 60% CUT / 40% LOX, EX mutation.
    3. Config 3 (FRD Selection):
       - Mirrored initial population (N=50), Fitness Rank Distribution (FRD) selection,
         60% CUT / 40% LOX, Exchange (EX) + Shift (SH) mutation.
    4. Config 4 (Adaptive Dynamic Population - Optimal):
       - Mirrored initial population, FRD selection, 60% CUT / 40% LOX, EX + SH mutation,
         Adaptive Dynamic Population resizing (Eiben et al., 2004).
    """

    @classmethod
    def schedule(
        cls,
        jobs: List[Job],
        machines: List[Machine],
        current_time: float,
        config_tier: int = 4,
        population_size: Optional[int] = None,
        max_generations: int = 25,
        w_makespan: float = 1.0,
        w_tardiness: float = 1.8
    ) -> ScheduleResult:
        start_cpu = time.perf_counter()

        # Determine settings based on config tier (1 to 4)
        if config_tier == 1:
            pop_size = population_size or 35
            use_mirroring = False
            selection_mode = "ROULETTE"
            crossover_cut_prob = 0.8
            use_shift_mutation = False
            variable_population = False
            config_name = "Config 1 (Baseline: Random Pop + Roulette)"
        elif config_tier == 2:
            pop_size = population_size or 45
            use_mirroring = True
            selection_mode = "ROULETTE"
            crossover_cut_prob = 0.6
            use_shift_mutation = False
            variable_population = False
            config_name = "Config 2 (Mirrored Pop + LOX Crossover)"
        elif config_tier == 3:
            pop_size = population_size or 45
            use_mirroring = True
            selection_mode = "FRD"
            crossover_cut_prob = 0.6
            use_shift_mutation = True
            variable_population = False
            config_name = "Config 3 (Mirrored Pop + FRD Selection + Shift Mutation)"
        else: # Config 4 (Optimal)
            pop_size = population_size or 40
            use_mirroring = True
            selection_mode = "FRD"
            crossover_cut_prob = 0.6
            use_shift_mutation = True
            variable_population = True
            config_name = "Config 4 (Adaptive Pop + FRD + LOX + Mirroring - Optimal)"

        # 1. State preservation: lock completed and running operations
        scheduled_tasks: List[ScheduledTask] = []
        machine_free_time: Dict[str, float] = {}
        machine_intervals: Dict[str, List[Tuple[float, float]]] = {m.machine_id: [] for m in machines}

        for m in machines:
            if m.status in (MachineStatus.DOWN, MachineStatus.MAINTENANCE):
                downtime_rem = m.remaining_processing_time if m.remaining_processing_time > 1e-4 else 1e6
                free_at = current_time + downtime_rem
                machine_free_time[m.machine_id] = free_at
                machine_intervals[m.machine_id].append((current_time, free_at))
            elif m.status == MachineStatus.BUSY:
                free_at = current_time + m.remaining_processing_time
                machine_free_time[m.machine_id] = free_at
                if m.remaining_processing_time > 1e-4:
                    machine_intervals[m.machine_id].append((current_time, free_at))
            else:
                machine_free_time[m.machine_id] = current_time

        job_next_op_idx: Dict[str, int] = {}
        job_ready_time: Dict[str, float] = {}
        job_map: Dict[str, Job] = {j.job_id: j for j in jobs}

        for j in jobs:
            next_idx = 0
            latest_comp = j.arrival_time
            for idx, op in enumerate(j.operations):
                if op.status == OperationStatus.COMPLETED:
                    if op.end_time is not None:
                        latest_comp = max(latest_comp, op.end_time)
                        scheduled_tasks.append(
                            ScheduledTask(
                                job_id=j.job_id,
                                job_name=j.name,
                                operation_sequence=op.sequence,
                                operation_name=op.name,
                                machine_id=op.assigned_machine_id or op.machine_id,
                                start_time=op.start_time or 0.0,
                                end_time=op.end_time or 0.0,
                                duration=op.duration,
                                is_completed=True
                            )
                        )
                    next_idx = idx + 1
                elif op.status == OperationStatus.RUNNING:
                    start_t = op.start_time or current_time
                    run_m_id = op.assigned_machine_id or op.machine_id
                    m_obj = next((m for m in machines if m.machine_id == run_m_id), None)
                    rem_t = m_obj.remaining_processing_time if (m_obj and m_obj.remaining_processing_time > 1e-4) else op.duration
                    end_t = current_time + rem_t
                    scheduled_tasks.append(
                        ScheduledTask(
                            job_id=j.job_id,
                            job_name=j.name,
                            operation_sequence=op.sequence,
                            operation_name=op.name,
                            machine_id=run_m_id,
                            start_time=start_t,
                            end_time=round(end_t, 2),
                            duration=op.duration,
                            is_running=True
                        )
                    )
                    machine_free_time[run_m_id] = max(machine_free_time.get(run_m_id, current_time), end_t)
                    machine_intervals.setdefault(run_m_id, []).append((start_t, end_t))
                    latest_comp = max(latest_comp, end_t)
                    next_idx = idx + 1
                    break
            job_next_op_idx[j.job_id] = next_idx
            job_ready_time[j.job_id] = max(latest_comp, current_time)

        # Pending operations to be scheduled
        genes_list: List[str] = []
        for j_id, idx in job_next_op_idx.items():
            j = job_map[j_id]
            for _ in range(idx, len(j.operations)):
                genes_list.append(j_id)

        all_machine_ids = {m.machine_id for m in machines}

        if not genes_list:
            duration_ms = (time.perf_counter() - start_cpu) * 1000.0
            due_dates = {j.job_id: j.due_date for j in jobs}
            arrivals = {j.job_id: j.arrival_time for j in jobs}
            machine_ids = [m.machine_id for m in machines]
            metrics = ScheduleValidator.calculate_metrics(
                tasks=scheduled_tasks,
                jobs_due_dates=due_dates,
                jobs_arrival_times=arrivals,
                machine_ids=machine_ids,
                computation_time_ms=duration_ms,
                solver_status="OPTIMAL"
            )
            return ScheduleResult(
                schedule_id=f"SCHED-GA-C{config_tier}-{uuid.uuid4().hex[:8]}",
                algorithm=f"GA_CONFIG_{config_tier}",
                created_at_sim_time=current_time,
                tasks=scheduled_tasks,
                metrics=metrics,
                explanation={
                    "strategy": f"GA {config_name}",
                    "reason": "All operations completed or currently active; genetic baseline preserved."
                }
            )

        def _earliest_start(m_id: str, min_ready: float, duration: float, intervals: Dict[str, List[Tuple[float, float]]]) -> float:
            cand = max(current_time, min_ready)
            for iv_s, iv_e in sorted(intervals.get(m_id, []), key=lambda x: (x[0], x[1])):
                if cand + duration <= iv_s + 1e-6:
                    return cand
                if cand < iv_e:
                    cand = iv_e
            return cand

        def decode_chromosome(chromosome: List[str]) -> Tuple[List[ScheduledTask], float, float]:
            curr_job_idx = dict(job_next_op_idx)
            curr_job_ready = dict(job_ready_time)
            curr_intervals = {m_id: list(ivs) for m_id, ivs in machine_intervals.items()}
            tasks: List[ScheduledTask] = []

            for j_id in chromosome:
                j = job_map[j_id]
                op_idx = curr_job_idx[j_id]
                if op_idx >= len(j.operations):
                    continue
                op = j.operations[op_idx]

                eligible_m = [op.machine_id] + [
                    alt for alt in (op.alternative_machines or [])
                    if alt in all_machine_ids and alt != op.machine_id
                ]
                best_m = eligible_m[0]
                best_start = _earliest_start(best_m, curr_job_ready[j_id], op.duration, curr_intervals)
                for alt_m in eligible_m[1:]:
                    cand_start = _earliest_start(alt_m, curr_job_ready[j_id], op.duration, curr_intervals)
                    if cand_start < best_start - 1e-6:
                        best_start = cand_start
                        best_m = alt_m

                best_end = best_start + op.duration
                curr_intervals.setdefault(best_m, []).append((best_start, best_end))
                curr_job_ready[j_id] = best_end
                curr_job_idx[j_id] += 1

                tasks.append(
                    ScheduledTask(
                        job_id=j.job_id,
                        job_name=j.name,
                        operation_sequence=op.sequence,
                        operation_name=op.name,
                        machine_id=best_m,
                        start_time=round(best_start, 2),
                        end_time=round(best_end, 2),
                        duration=op.duration,
                        is_running=False,
                        is_completed=False
                    )
                )

            all_tasks = scheduled_tasks + tasks
            c_max = max((t.end_time for t in all_tasks), default=current_time)
            job_finish = {}
            for t in all_tasks:
                job_finish[t.job_id] = max(job_finish.get(t.job_id, 0.0), t.end_time)
            tardiness = 0.0
            for j in jobs:
                if j.due_date is not None and j.job_id in job_finish:
                    tardiness += max(0.0, job_finish[j.job_id] - float(j.due_date))

            return all_tasks, c_max, tardiness

        def evaluate_fitness(chromosome: List[str]) -> Tuple[float, float, float]:
            _, c_max, tardiness = decode_chromosome(chromosome)
            z = (w_makespan * c_max) + (w_tardiness * tardiness)
            fitness = 1.0 / (1.0 + z)
            return fitness, c_max, tardiness

        # 2. Population Initialization
        base_chromosome = list(genes_list)
        population: List[List[str]] = []

        if use_mirroring:
            raw_candidates = []
            for _ in range(pop_size):
                cand = list(base_chromosome)
                random.shuffle(cand)
                raw_candidates.append(cand)
                raw_candidates.append(list(reversed(cand)))

            scored_candidates = []
            for ind in raw_candidates:
                fit, c_max, tard = evaluate_fitness(ind)
                scored_candidates.append((fit, c_max, tard, ind))

            scored_candidates.sort(key=lambda x: -x[0])
            population = [item[3] for item in scored_candidates[:pop_size]]
        else:
            # Pure random without mirroring
            for _ in range(pop_size):
                cand = list(base_chromosome)
                random.shuffle(cand)
                population.append(cand)

        best_chromosome = population[0]
        best_fitness, best_cmax, best_tard = evaluate_fitness(best_chromosome)
        stagnation_count = 0

        # 3. Evolution Loop
        for gen in range(max_generations):
            pop_scores = [evaluate_fitness(ind) for ind in population]
            sorted_indices = sorted(range(len(population)), key=lambda idx: -pop_scores[idx][0])
            sorted_pop = [population[idx] for idx in sorted_indices]
            sorted_fitnesses = [pop_scores[idx][0] for idx in sorted_indices]

            gen_best_fitness = sorted_fitnesses[0]
            if gen_best_fitness > best_fitness:
                best_fitness = gen_best_fitness
                best_chromosome = list(sorted_pop[0])
                best_cmax = pop_scores[sorted_indices[0]][1]
                best_tard = pop_scores[sorted_indices[0]][2]
                stagnation_count = 0
                if variable_population:
                    pop_size = min(75, pop_size + 2)
            else:
                stagnation_count += 1
                if variable_population and stagnation_count >= 3:
                    pop_size = min(70, pop_size + 4)
                    stagnation_count = 0

            # Elitism: preserve top 2 individuals
            next_generation: List[List[str]] = [list(sorted_pop[0]), list(sorted_pop[1])]
            m_len = len(sorted_pop)

            # Selection probabilities
            if selection_mode == "FRD":
                weights = [2.0 * (m_len - r) / (m_len * (m_len + 1)) for r in range(m_len)]
            else:
                total_fit = sum(sorted_fitnesses) or 1.0
                weights = [f / total_fit for f in sorted_fitnesses]

            while len(next_generation) < pop_size:
                p1, p2 = random.choices(sorted_pop, weights=weights, k=2)

                # Crossover
                if random.random() < 0.85 and len(p1) > 2:
                    if random.random() < crossover_cut_prob:
                        cut = random.randint(1, len(p1) - 1)
                        child1_head = p1[:cut]
                        head_counts: Dict[str, int] = {}
                        for g in child1_head:
                            head_counts[g] = head_counts.get(g, 0) + 1
                        tail = []
                        for g in p2:
                            if head_counts.get(g, 0) < genes_list.count(g):
                                tail.append(g)
                                head_counts[g] = head_counts.get(g, 0) + 1
                        child1 = child1_head + tail
                    else:
                        pt1 = random.randint(0, len(p1) - 2)
                        pt2 = random.randint(pt1 + 1, len(p1))
                        child1_mid = p1[pt1:pt2]
                        child1_counts: Dict[str, int] = {}
                        for g in child1_mid:
                            child1_counts[g] = child1_counts.get(g, 0) + 1
                        remaining_genes = []
                        p2_counts: Dict[str, int] = {}
                        for g in p2:
                            max_allowed = genes_list.count(g) - child1_counts.get(g, 0)
                            if p2_counts.get(g, 0) < max_allowed:
                                remaining_genes.append(g)
                                p2_counts[g] = p2_counts.get(g, 0) + 1
                        child1 = remaining_genes[:pt1] + child1_mid + remaining_genes[pt1:]
                else:
                    child1 = list(p1)

                # Mutation
                if random.random() < 0.18 and len(child1) > 2:
                    if not use_shift_mutation or random.random() < 0.5:
                        i1, i2 = random.sample(range(len(child1)), 2)
                        child1[i1], child1[i2] = child1[i2], child1[i1]
                    else:
                        pos = random.randint(0, len(child1) - 1)
                        gene = child1.pop(pos)
                        new_pos = random.randint(0, len(child1))
                        child1.insert(new_pos, gene)

                next_generation.append(child1)

            population = next_generation

        # Decode optimal chromosome
        final_tasks, final_cmax, final_tard = decode_chromosome(best_chromosome)
        duration_ms = (time.perf_counter() - start_cpu) * 1000.0

        due_dates = {j.job_id: j.due_date for j in jobs}
        arrivals = {j.job_id: j.arrival_time for j in jobs}
        machine_ids = [m.machine_id for m in machines]

        metrics = ScheduleValidator.calculate_metrics(
            tasks=final_tasks,
            jobs_due_dates=due_dates,
            jobs_arrival_times=arrivals,
            machine_ids=machine_ids,
            computation_time_ms=duration_ms,
            solver_status="OPTIMAL"
        )

        return ScheduleResult(
            schedule_id=f"SCHED-GA-C{config_tier}-{uuid.uuid4().hex[:8]}",
            algorithm=f"GA_CONFIG_{config_tier}",
            created_at_sim_time=current_time,
            tasks=final_tasks,
            metrics=metrics,
            explanation={
                "strategy": f"GA {config_name}",
                "generations": max_generations,
                "population_size": pop_size,
                "best_fitness": round(best_fitness, 6),
                "config_tier": config_tier,
                "reason": (
                    f"Evolved feasible schedule using {config_name} over {max_generations} generations. "
                    f"Final makespan: {metrics.makespan} hrs with tardiness: {metrics.total_tardiness} hrs."
                )
            }
        )
