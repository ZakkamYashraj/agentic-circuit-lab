import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# tests never touch real APIs: start every test with no keys configured
for k in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "XAI_API_KEY", "AGENT_LLM", "XAI_MODEL"):
    os.environ.pop(k, None)
