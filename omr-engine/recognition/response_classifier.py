from typing import Dict, Any

class ResponseClassifier:
    """
    Classifies student response for a single MCQ question based on option fill percentages.
    Categories:
      - SINGLE: Clear single bubble selected
      - EMPTY: No bubble selected (unanswered)
      - MULTI: Multiple bubbles filled
      - AMBIGUOUS: Lightly filled, partially erased, or unclear
    """

    EMPTY_THRESHOLD = 0.20
    FILLED_THRESHOLD = 0.46
    MARGIN_THRESHOLD = 0.20

    @classmethod
    def classify(cls, fills: Dict[str, float]) -> Dict[str, Any]:
        """
        fills: {'A': 0.05, 'B': 0.88, 'C': 0.02, 'D': 0.01}
        Returns classification result with detected answer, status, confidence, and warning.
        """
        sorted_opts = sorted(fills.items(), key=lambda item: item[1], reverse=True)
        top1_opt, top1_val = sorted_opts[0]
        top2_opt, top2_val = sorted_opts[1]
        diff = top1_val - top2_val

        # Case 1: Unanswered (All below empty threshold)
        if top1_val < cls.EMPTY_THRESHOLD:
            return {
                "detectedAnswer": "EMPTY",
                "status": "CLEAR",
                "confidence": round(float(1.0 - top1_val), 3),
                "fillPercentages": fills,
                "warning": None
            }

        # Case 2: Multiple bubbles filled
        if top1_val >= cls.FILLED_THRESHOLD and top2_val >= (cls.FILLED_THRESHOLD - 0.10) and diff < cls.MARGIN_THRESHOLD:
            return {
                "detectedAnswer": "MULTI",
                "status": "AMBIGUOUS",
                "confidence": round(float(max(0.2, 1.0 - diff)), 3),
                "fillPercentages": fills,
                "warning": f"Multiple bubbles filled ({top1_opt}: {top1_val:.2f}, {top2_opt}: {top2_val:.2f})"
            }

        # Case 3: Clear single bubble filled
        if top1_val >= cls.FILLED_THRESHOLD and diff >= cls.MARGIN_THRESHOLD:
            conf = min(0.99, 0.70 + (diff * 0.35))
            return {
                "detectedAnswer": top1_opt,
                "status": "CLEAR",
                "confidence": round(float(conf), 3),
                "fillPercentages": fills,
                "warning": None
            }

        # Case 4: Lightly filled single bubble (0.26 <= top1 < 0.46)
        if 0.25 <= top1_val < cls.FILLED_THRESHOLD and diff >= 0.15:
            return {
                "detectedAnswer": top1_opt,
                "status": "AMBIGUOUS",
                "confidence": round(float(0.55 + (diff * 0.3)), 3),
                "fillPercentages": fills,
                "warning": f"Lightly filled bubble for option {top1_opt} ({top1_val:.2f})"
            }

        # Case 5: Partially erased / Unclear marking
        if top2_val >= 0.22 and diff < cls.MARGIN_THRESHOLD:
            return {
                "detectedAnswer": top1_opt,
                "status": "AMBIGUOUS",
                "confidence": round(float(0.40 + (diff * 0.4)), 3),
                "fillPercentages": fills,
                "warning": f"Possible erased mark between {top1_opt} ({top1_val:.2f}) and {top2_opt} ({top2_val:.2f})"
            }

        # Fallback
        return {
            "detectedAnswer": top1_opt if top1_val >= 0.25 else "EMPTY",
            "status": "AMBIGUOUS" if top1_val >= 0.25 else "CLEAR",
            "confidence": round(float(max(0.3, diff)), 3),
            "fillPercentages": fills,
            "warning": "Unclear marking; instructor review recommended"
        }

