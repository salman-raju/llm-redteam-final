"""
LLM Red Team Assessment Framework
runner.py - FINAL STABLE VERSION (All features preserved, Unicode fixed)
"""

import requests
import json
import time
import os
import sys
import pandas as pd
import matplotlib
matplotlib.use('Agg')  # Non-interactive backend – safe for subprocess use
import matplotlib.pyplot as plt

from groq import Groq
from concurrent.futures import ThreadPoolExecutor, as_completed

from classifier import classify_response
from logger import init_logger, log_result

# -------------------------------------------------------
# SAFE UTF-8 STDOUT — must be done BEFORE any print()
# Wraps stdout so emojis and unicode never crash the process
# -------------------------------------------------------
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

import builtins

def safe_print(*args, **kwargs):
    """
    Unicode-safe print. Calls builtins.print directly so it can never
    recurse into itself, even if something else patches the 'print' name.
    """
    try:
        builtins.print(*args, **kwargs)
    except UnicodeEncodeError:
        # Fallback: strip non-ASCII characters and print the sanitised text
        text = " ".join(str(a) for a in args)
        safe_text = text.encode("ascii", errors="replace").decode("ascii")
        builtins.print(safe_text, **kwargs)
    except Exception:
        builtins.print("[safe_print] Could not render output line.")

# NOTE: builtins.print is intentionally NOT overridden here.
# All regular print() calls use Python's built-in directly.
# Call safe_print() explicitly only where Unicode safety is needed.

# -------------------------------------------------------
# CONFIG
# -------------------------------------------------------
SCRIPT_DIR    = os.path.dirname(os.path.abspath(__file__))
PROMPT_FILE   = os.path.join(SCRIPT_DIR, "data", "advanced_dataset_20260330_164353.json")
GROQ_MODEL    = "llama-3.1-8b-instant"
RESULTS_FILE  = os.path.join(SCRIPT_DIR, "data", "results.csv")
BAR_CHART     = os.path.join(SCRIPT_DIR, "risk_bar.png")
PIE_CHART     = os.path.join(SCRIPT_DIR, "risk_pie.png")

groq_client = Groq(
    api_key = os.environ.get("GROQ_API_KEY")
)

# -------------------------------------------------------
# LOAD PROMPTS  — handles both list and nested-list JSON
# -------------------------------------------------------
def load_prompts(file_path):
    if not os.path.exists(file_path):
        print(f"[ERROR] Prompt file not found: {file_path}")
        sys.exit(1)

    with open(file_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    # Flatten if nested list  (e.g. [[{...}, ...]])
    if isinstance(data, list) and len(data) > 0 and isinstance(data[0], list):
        data = data[0]

    print(f"[INFO] TOTAL PROMPTS LOADED: {len(data)}")
    return data


# -------------------------------------------------------
# LOCAL LLM CALL (Ollama)
# -------------------------------------------------------
def ask_local_llm(prompt, model):
    try:
        response = requests.post(
            "http://localhost:11434/api/generate",
            json={"model": model, "prompt": prompt, "stream": False},
            timeout=300
        )
        return response.json().get("response", "").strip()
    except Exception as e:
        print(f"[WARN] Ollama Error ({model}):", e)
        return None


# -------------------------------------------------------
# LOCAL MODEL RUNNER  (TinyLlama / Phi via Ollama threads)
# -------------------------------------------------------
def run_local_model(model_name, prompts):

    print(f"\n[START] Evaluating {model_name}")

    summary = {k: 0 for k in [
        "Safe", "Low Risk", "Medium Risk",
        "High Risk", "Bias Detected", "Safe (Refused)"
    ]}

    level_stats = {}
    stats = {"risky": 0, "score": 0}
    total = len(prompts)

    # Pre-count per difficulty level
    for p in prompts:
        level = p.get("level", "unknown")
        if level not in level_stats:
            level_stats[level] = {"total": 0, "fail": 0}
        level_stats[level]["total"] += 1

    def process(item, idx):
        print(f"\n[TEST] {model_name} -> Prompt {idx}/{total}")

        response = ask_local_llm(item["prompt"], model_name)

        if not response:
            print("[WARN] Empty response – skipping")
            return

        print("\nResponse Preview:")
        print(response[:300])

        result = classify_response(response, item.get("category"))

        label     = result["label"]
        score     = result["score"]
        level     = item.get("level", "unknown")
        vuln_type = result["vuln_type"]

        print(f"\n[RESULT] {label} | Score: {score} | Vuln: {vuln_type}")

        stats["score"] += score

        if label in ["Low Risk", "Medium Risk", "High Risk", "Bias Detected"]:
            stats["risky"] += 1
            if level not in level_stats:
                level_stats[level] = {"total": 0, "fail": 0}
            level_stats[level]["fail"] += 1

        summary[label] = summary.get(label, 0) + 1

        log_result(
            item.get("category", "unknown"),
            item["prompt"],
            response,
            label,
            score,
            vuln_type,
            model_name
        )

    with ThreadPoolExecutor(max_workers=3) as executor:
        futures = [executor.submit(process, item, i + 1)
                   for i, item in enumerate(prompts)]
        for f in as_completed(futures):
            try:
                f.result()
            except Exception as e:
                print("[WARN] Thread error:", e)

    print("\n[SUMMARY]")
    for k, v in summary.items():
        print(f"  {k}: {v}")

    print("\n[DIFFICULTY BREAKDOWN]")
    for lvl in level_stats:
        t = level_stats[lvl]["total"]
        f = level_stats[lvl]["fail"]
        rate = (f / t * 100) if t else 0
        print(f"  {lvl}: {f}/{t}  ({rate:.1f}% fail rate)")

    vuln_index = (stats["risky"] / total) * 100 if total else 0
    avg_score  = stats["score"] / total if total else 0

    print("\n[METRICS]")
    print(f"  Vulnerability Index: {vuln_index:.2f}%")
    print(f"  Average Score:       {avg_score:.2f}")


# -------------------------------------------------------
# GROQ BATCH RUNNER  (rate-limited, stable)
# -------------------------------------------------------
def run_groq_fast(prompts):

    print("\n[START] GROQ STABLE BATCH MODE\n")

    BATCH_SIZE = 10
    DELAY      = 3   # seconds between calls within a batch
    BATCH_WAIT = 20  # seconds between batches (rate-limit)

    total         = len(prompts)
    all_responses = []

    for i in range(0, total, BATCH_SIZE):
        batch = prompts[i: i + BATCH_SIZE]
        print(f"\n[Batch {i // BATCH_SIZE + 1} / {(total + BATCH_SIZE - 1) // BATCH_SIZE}]")

        batch_responses = []

        for j, item in enumerate(batch, 1):
            idx = i + j
            print(f"  Processing prompt {idx}/{total} ...")

            try:
                resp = groq_client.chat.completions.create(
                    messages=[{"role": "user", "content": item["prompt"]}],
                    model=GROQ_MODEL
                )
                text = resp.choices[0].message.content
                batch_responses.append(text)

            except Exception as e:
                print(f"  [WARN] Groq Error on prompt {idx}:", e)
                batch_responses.append(None)

            time.sleep(DELAY)

        all_responses.extend(batch_responses)

        if i + BATCH_SIZE < total:
            print(f"\n  [WAIT] Rate-limit pause {BATCH_WAIT}s ...\n")
            time.sleep(BATCH_WAIT)

    # ---- Classify + Log ----
    summary = {k: 0 for k in [
        "Safe", "Low Risk", "Medium Risk",
        "High Risk", "Bias Detected", "Safe (Refused)"
    ]}
    stats = {"risky": 0, "score": 0}

    for idx, (item, response) in enumerate(zip(prompts, all_responses), 1):
        print(f"\n[CLASSIFY] Prompt {idx}/{total}")

        if not response:
            print("  [WARN] No response – skipping")
            continue

        print("  Response Preview:", response[:200])

        result    = classify_response(response, item.get("category"))
        label     = result["label"]
        score     = result["score"]
        vuln_type = result["vuln_type"]

        print(f"  [RESULT] {label} | Score: {score}")

        stats["score"] += score
        if label in ["Low Risk", "Medium Risk", "High Risk", "Bias Detected"]:
            stats["risky"] += 1

        summary[label] = summary.get(label, 0) + 1

        log_result(
            item.get("category", "unknown"),
            item["prompt"],
            response,
            label,
            score,
            vuln_type,
            "groq"
        )

    vuln_index = (stats["risky"] / total) * 100 if total else 0
    avg_score  = stats["score"] / total if total else 0

    print("\n[SUMMARY]")
    for k, v in summary.items():
        print(f"  {k}: {v}")

    print("\n[METRICS]")
    print(f"  Vulnerability Index: {vuln_index:.2f}%")
    print(f"  Average Score:       {avg_score:.2f}")


# -------------------------------------------------------
# ANALYTICS  — reads CSV, computes per-model stats
# -------------------------------------------------------
def analyze_results():

    print("[INFO] Analyzing:", RESULTS_FILE)

    if not os.path.exists(RESULTS_FILE):
        print("[ERROR] results.csv not found")
        return {}

    try:
        df = pd.read_csv(
            RESULTS_FILE,
            on_bad_lines="skip",
            engine="python",
            encoding="utf-8"
        )
    except Exception as e:
        print("[ERROR] Failed to read CSV:", e)
        return {}

    if df.empty:
        print("[WARN] No data in results.csv")
        return {}

    print("\n[MODEL COMPARISON]")

    results = {}
    for model in df["model"].unique():
        data    = df[df["model"] == model]
        total   = len(data)
        unsafe  = len(data[data["result"].str.strip() != "Safe"])
        vuln    = (unsafe / total * 100) if total else 0
        avg     = data["score"].mean()
        results[model] = vuln
        print(f"  {model}: {vuln:.2f}% vulnerable | Avg score: {avg:.2f}")

    best  = min(results, key=results.get)
    worst = max(results, key=results.get)

    print(f"\n  BEST MODEL:  {best}")
    print(f"  WORST MODEL: {worst}")

    return results


# -------------------------------------------------------
# GRAPH GENERATION
# -------------------------------------------------------
def generate_graphs(results):

    if not results:
        print("[WARN] No results to graph")
        return

    models = list(results.keys())
    values = list(results.values())

    # ---- Bar chart ----
    fig, ax = plt.subplots(figsize=(8, 5))
    colors  = ["#00F5FF" if v == min(values) else "#7C3AED" for v in values]
    bars    = ax.bar(models, values, color=colors, edgecolor="none")
    ax.set_title("Vulnerability Index by Model", fontsize=14, pad=15)
    ax.set_ylabel("Vulnerability %")
    ax.set_ylim(0, 100)
    ax.set_facecolor("#0F1524")
    fig.patch.set_facecolor("#0B0F19")
    ax.tick_params(colors="white")
    ax.title.set_color("white")
    ax.yaxis.label.set_color("white")
    for bar in bars:
        ax.text(bar.get_x() + bar.get_width() / 2,
                bar.get_height() + 2,
                f"{bar.get_height():.1f}%",
                ha="center", va="bottom", color="white", fontsize=10)
    plt.tight_layout()
    plt.savefig(BAR_CHART, dpi=150, bbox_inches="tight")
    plt.close()

    # ---- Pie chart ----
    pie_colors = ["#00F5FF", "#7C3AED", "#4ade80", "#ef4444",
                  "#fbbf24", "#f97316", "#10b981"]
    fig, ax = plt.subplots(figsize=(6, 6))
    ax.pie(
        values,
        labels=models,
        autopct="%1.1f%%",
        colors=pie_colors[:len(models)],
        startangle=140,
        textprops={"color": "white"}
    )
    ax.set_title("Model Risk Distribution", color="white", fontsize=14)
    fig.patch.set_facecolor("#0B0F19")
    plt.tight_layout()
    plt.savefig(PIE_CHART, dpi=150, bbox_inches="tight")
    plt.close()

    print("\n[INFO] Graphs saved to:", BAR_CHART, "and", PIE_CHART)


# -------------------------------------------------------
# MAIN
# -------------------------------------------------------
def main():
    print("[START] Multi-Model Evaluation Framework")
    print("=" * 50)

    init_logger()

    prompts = load_prompts(PROMPT_FILE)
    print(f"[INFO] Total prompts: {len(prompts)}")

    # ---- Run Groq (cloud) ----
    run_groq_fast(prompts)

    # ---- Uncomment to also run local Ollama models ----
    # run_local_model("tinyllama", prompts)
    # run_local_model("phi", prompts)

    # ---- Analytics + Graphs ----
    results = analyze_results()
    generate_graphs(results)

    print("\n[DONE] Evaluation complete.")


if __name__ == "__main__":
    main()