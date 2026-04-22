import json

with open("daily_prompts_2026_02_23.json", "r", encoding="utf-8") as f:
    data = json.load(f)

print("Total prompts:", len(data))
print("\nSample item:")
print(data[0])