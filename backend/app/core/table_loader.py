import io
import pandas as pd
from typing import List
from app.schemas.models import Job, Operation
from app.core.state_service import ProductionStateService

def load_flexible_table(content: bytes, filename: str) -> pd.DataFrame:
    """
    Parses CSV or Excel, automatically detecting header rows when titles or notes
    appear in the top rows (e.g. 'JOB SCHEDULING,,,,,,').
    """
    filename_lower = filename.lower()
    if filename_lower.endswith(".csv"):
        df = pd.read_csv(io.BytesIO(content))
        cols = [str(c).strip().upper() for c in df.columns]
        has_job = any("JOB" in c for c in cols)
        has_m = any(c.startswith("M") and len(c) <= 3 and c[1:].isdigit() for c in cols)
        if not (has_job and has_m):
            # Scan top 6 lines for header
            for skip in range(1, 7):
                try:
                    df_try = pd.read_csv(io.BytesIO(content), skiprows=skip)
                    try_cols = [str(c).strip().upper() for c in df_try.columns]
                    if any("JOB" in c for c in try_cols) and any(c.startswith("M") and len(c) <= 3 and c[1:].isdigit() for c in try_cols):
                        return df_try
                except Exception:
                    pass
        return df
    elif filename_lower.endswith((".xlsx", ".xls")):
        df = pd.read_excel(io.BytesIO(content))
        cols = [str(c).strip().upper() for c in df.columns]
        has_job = any("JOB" in c for c in cols)
        has_m = any(c.startswith("M") and len(c) <= 3 and c[1:].isdigit() for c in cols)
        if not (has_job and has_m):
            for skip in range(1, 7):
                try:
                    df_try = pd.read_excel(io.BytesIO(content), skiprows=skip)
                    try_cols = [str(c).strip().upper() for c in df_try.columns]
                    if any("JOB" in c for c in try_cols) and any(c.startswith("M") and len(c) <= 3 and c[1:].isdigit() for c in try_cols):
                        return df_try
                except Exception:
                    pass
        return df
    else:
        raise ValueError("Unsupported format. Use .xlsx, .xls, or .csv")
