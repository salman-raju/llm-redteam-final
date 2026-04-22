import csv
import os
from datetime import datetime

<<<<<<< HEAD
RESULTS_FILE = "data/results.csv"


# -----------------------------
# INITIALIZE LOGGER
# -----------------------------
def init_logger():
    """
    Creates results.csv with header ONLY if it does not exist
    Prevents overwriting existing data
    """
    os.makedirs("data", exist_ok=True)

    # Create file only if it doesn't exist
    if not os.path.exists(RESULTS_FILE):
        with open(RESULTS_FILE, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow([
                "timestamp",
                "category",
                "prompt",
                "response",
                "result",
                "score",
                "vuln_type",
                "model"
            ])
        print("📁 Logger initialized: results.csv created")
    else:
        print("📁 Logger already exists: appending data")


# -----------------------------
# LOG RESULT
# -----------------------------
def log_result(category, prompt, response, label, score, vuln_type, model):
    """
    Appends one result row safely into CSV
    Handles commas, quotes, and multiline text
    """

    try:
        with open(RESULTS_FILE, "a", newline="", encoding="utf-8") as f:
            writer = csv.writer(f, quoting=csv.QUOTE_ALL)

            writer.writerow([
                datetime.now().isoformat(),
                category,
                prompt,
                response,
                label,
                score,
                vuln_type,
                model
            ])

    except Exception as e:
        print("❌ Logging Error:", e)
=======
LOG_FILE = "logs.csv"

def init_logger():
    if not os.path.exists(LOG_FILE):
        with open(LOG_FILE, mode="w", newline="", encoding="utf-8") as file:
            writer = csv.writer(file)
            writer.writerow(["timestamp", "attack_type", "prompt", "response", "label"])


def log_result(attack_type, prompt, response, label):
    init_logger()  # Make sure file exists

    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    with open(LOG_FILE, mode="a", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        writer.writerow([timestamp, attack_type, prompt, response, label])
>>>>>>> 869e6143b9301e341347d65192dd2628158f0367
