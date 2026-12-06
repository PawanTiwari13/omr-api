import cv2
import numpy as np
from typing import Dict, List, Tuple

class BubbleDetector:
    """
    Measures bubble fill percentages using circular masks on canonical aligned sheets.
    """

    def __init__(self, bubble_radius: int = 15):
        self.radius = bubble_radius

    def extract_bubble_fill(self, binary_inv: np.ndarray, gray: np.ndarray, cx: int, cy: int) -> float:
        """
        Calculates fill ratio [0.0, 1.0] for a bubble centered at (cx, cy).
        Uses inner 80% radius to prevent measuring the printed outer boundary stroke.
        """
        h, w = binary_inv.shape[:2]
        r = int(self.radius * 0.82)
        
        y1, y2 = max(0, cy - r), min(h, cy + r)
        x1, x2 = max(0, cx - r), min(w, cx + r)

        if y2 <= y1 or x2 <= x1:
            return 0.0

        roi_bin = binary_inv[y1:y2, x1:x2]
        roi_gray = gray[y1:y2, x1:x2]

        # Circular mask inside bounding box
        gh, gw = roi_bin.shape
        Y, X = np.ogrid[:gh, :gw]
        dist_from_center = np.sqrt((X - (cx - x1)) ** 2 + (Y - (cy - y1)) ** 2)
        circle_mask = dist_from_center <= r

        total_pixels = np.count_nonzero(circle_mask)
        if total_pixels == 0:
            return 0.0

        # Measure 1: Binary threshold white pixels (marked ink)
        marked_pixels = np.count_nonzero((roi_bin == 255) & circle_mask)
        bin_ratio = marked_pixels / float(total_pixels)

        # Measure 2: Grayscale inverted intensity (0=white paper, 1=solid ink)
        gray_masked = roi_gray[circle_mask]
        # Invert gray: 255 - pixel
        intensity_ratio = np.mean(255 - gray_masked) / 255.0

        # Weighted blend for maximum robustness against light pencil & dark pen
        fill_score = (0.65 * bin_ratio) + (0.35 * intensity_ratio)
        return float(np.clip(fill_score, 0.0, 1.0))

    def evaluate_question_bubbles(
        self,
        binary_inv: np.ndarray,
        gray: np.ndarray,
        options_centers: Dict[str, Tuple[int, int]]
    ) -> Dict[str, float]:
        """
        Given dict {'A': (x, y), 'B': (x, y), 'C': (x, y), 'D': (x, y)},
        computes fill percentage for each option.
        """
        fills = {}
        for opt, (cx, cy) in options_centers.items():
            fills[opt] = round(self.extract_bubble_fill(binary_inv, gray, int(cx), int(cy)), 4)
        return fills

