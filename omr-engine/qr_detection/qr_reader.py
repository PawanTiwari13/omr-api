import json
import cv2
import numpy as np

class QRCodeReader:
    """
    Detects and decodes QR codes on the OMR sheet to identify the exam, set, and sheet code.
    """

    def __init__(self):
        self.detector = cv2.QRCodeDetector()

    def decode(self, image: np.ndarray) -> dict:
        """
        Attempts to find and decode QR code in the image.
        Returns a dictionary of parsed metadata or default/fallback info.
        """
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if len(image.shape) == 3 else image
        
        # 1. Direct OpenCV QR decode
        data, bbox, _ = self.detector.detectAndDecode(gray)
        if data:
            return self._parse_qr_data(data)

        # 2. Try on upper-right / top quadrant where QR is placed in template
        h, w = gray.shape[:2]
        top_half = gray[0:int(h * 0.4), int(w * 0.5):w]
        data, bbox, _ = self.detector.detectAndDecode(top_half)
        if data:
            return self._parse_qr_data(data)

        # 3. Try with thresholding if low contrast
        _, thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        data, bbox, _ = self.detector.detectAndDecode(thresh)
        if data:
            return self._parse_qr_data(data)

        # 4. Try resized top quadrant
        resized_top = cv2.resize(top_half, (0, 0), fx=1.5, fy=1.5, interpolation=cv2.INTER_CUBIC)
        data, bbox, _ = self.detector.detectAndDecode(resized_top)
        if data:
            return self._parse_qr_data(data)

        return {
            "found": False,
            "raw": None,
            "examId": None,
            "setCode": "A",
            "sheetCode": None,
            "templateId": None,
            "totalQuestions": 50,
            "warning": "QR code could not be decoded automatically. Falling back to default Set A."
        }

    def _parse_qr_data(self, data_str: str) -> dict:
        try:
            parsed = json.loads(data_str)
            return {
                "found": True,
                "raw": data_str,
                "examId": parsed.get("examId"),
                "setCode": parsed.get("setCode", "A"),
                "sheetCode": parsed.get("sheetCode"),
                "templateId": parsed.get("templateId"),
                "totalQuestions": parsed.get("totalQuestions", 50),
                "warning": None
            }
        except Exception:
            # Fallback if plain text e.g. "EXAM_ID|SET_A|SHEET_001"
            parts = data_str.split("|")
            return {
                "found": True,
                "raw": data_str,
                "examId": parts[0] if len(parts) > 0 else None,
                "setCode": parts[1] if len(parts) > 1 else "A",
                "sheetCode": parts[2] if len(parts) > 2 else None,
                "templateId": None,
                "totalQuestions": 50,
                "warning": None
            }

