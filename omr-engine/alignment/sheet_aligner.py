import cv2
import numpy as np
from typing import Tuple, Optional, List

class SheetAligner:
    """
    Detects corner fiducial markers (Top-Left, Top-Right, Bottom-Left, Bottom-Right)
    and warps the OMR sheet to canonical template dimensions.
    """

    def __init__(self, canonical_width: int = 1654, canonical_height: int = 2339):
        # Default canonical size: A4 at 200 DPI (1654 x 2339)
        self.target_w = canonical_width
        self.target_h = canonical_height
        # Exact canonical corner marker centroids (calculated from 34.0 pt offset)
        self.canonical_corners = np.float32([
            [94.5, 94.5],                            # Top-Left
            [self.target_w - 94.5, 94.5],            # Top-Right
            [94.5, self.target_h - 94.5],            # Bottom-Left
            [self.target_w - 94.5, self.target_h - 94.5]  # Bottom-Right
        ])

    def align(self, image: np.ndarray) -> Tuple[np.ndarray, bool, dict]:
        """
        Attempts to align the sheet using 4 corner fiducial markers.
        Returns:
            - warped_image: Canonical-sized aligned image
            - is_aligned: True if 4 fiducials found and warped
            - info: Alignment diagnostics and detected corners
        """
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if len(image.shape) == 3 else image
        h, w = gray.shape[:2]

        corners = self._find_corner_markers(gray)
        
        if corners is not None:
            # Warp perspective using detected 4 corners
            matrix = cv2.getPerspectiveTransform(corners, self.canonical_corners)
            warped = cv2.warpPerspective(image, matrix, (self.target_w, self.target_h), flags=cv2.INTER_CUBIC)
            return warped, True, {
                "method": "fiducial_markers",
                "detected_corners": corners.tolist(),
                "canonical_size": [self.target_w, self.target_h]
            }

        # Fallback 1: Find largest 4-point contour (page border)
        page_corners = self._find_page_contour(gray)
        if page_corners is not None:
            matrix = cv2.getPerspectiveTransform(page_corners, np.float32([
                [0, 0], [self.target_w, 0], [0, self.target_h], [self.target_w, self.target_h]
            ]))
            warped = cv2.warpPerspective(image, matrix, (self.target_w, self.target_h), flags=cv2.INTER_CUBIC)
            return warped, True, {
                "method": "page_contour",
                "detected_corners": page_corners.tolist(),
                "canonical_size": [self.target_w, self.target_h]
            }

        # Fallback 2: Direct resize to canonical dimensions
        warped = cv2.resize(image, (self.target_w, self.target_h), interpolation=cv2.INTER_AREA)
        return warped, False, {
            "method": "direct_resize",
            "warning": "Fiducial markers not found; resized directly. Accuracy may be affected if rotated."
        }

    def _find_corner_markers(self, gray: np.ndarray) -> Optional[np.ndarray]:
        """
        Looks for the 4 dark square markers near the 4 quadrants of the sheet.
        """
        h, w = gray.shape[:2]
        
        # Binary threshold where dark markers are white
        _, thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

        # Search zones for each of the 4 corners: 25% of width/height
        zones = {
            "TL": (0, int(h * 0.25), 0, int(w * 0.25)),
            "TR": (0, int(h * 0.25), int(w * 0.75), w),
            "BL": (int(h * 0.75), h, 0, int(w * 0.25)),
            "BR": (int(h * 0.75), h, int(w * 0.75), w),
        }

        found_centers = {}

        for corner_name, (y1, y2, x1, x2) in zones.items():
            roi = thresh[y1:y2, x1:x2]
            contours, _ = cv2.findContours(roi, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            
            best_contour = None
            best_score = -1.0
            
            for cnt in contours:
                area = cv2.contourArea(cnt)
                # Fiducial square marker is ~50x50 px (area ~2500 px)
                if area < 1200 or area > 4500:
                    continue

                peri = cv2.arcLength(cnt, True)
                approx = cv2.approxPolyDP(cnt, 0.04 * peri, True)
                
                # Markers are roughly 4-sided squares
                x, y, cw, ch = cv2.boundingRect(cnt)
                aspect_ratio = float(cw) / ch if ch > 0 else 0
                if 0.70 <= aspect_ratio <= 1.40 and len(approx) in [4, 5, 6, 8]:
                    score = area / (cw * ch) # Solid square has fill ratio ~ 1.0
                    if score > 0.65 and score > best_score:
                        best_score = score
                        best_contour = cnt
                        # Center in full image coordinates
                        M = cv2.moments(cnt)
                        if M["m00"] > 0:
                            cx = x1 + (M["m10"] / M["m00"])
                            cy = y1 + (M["m01"] / M["m00"])
                            found_centers[corner_name] = (cx, cy)

        if len(found_centers) == 4:
            return np.float32([
                found_centers["TL"],
                found_centers["TR"],
                found_centers["BL"],
                found_centers["BR"]
            ])

        return None

    def _find_page_contour(self, gray: np.ndarray) -> Optional[np.ndarray]:
        blurred = cv2.GaussianBlur(gray, (5, 5), 0)
        edges = cv2.Canny(blurred, 50, 150)
        contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        contours = sorted(contours, key=cv2.contourArea, reverse=True)[:5]

        for cnt in contours:
            peri = cv2.arcLength(cnt, True)
            approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)
            if len(approx) == 4 and cv2.contourArea(cnt) > (gray.shape[0] * gray.shape[1] * 0.5):
                pts = approx.reshape(4, 2)
                # Order points: TL, TR, BL, BR
                rect = np.zeros((4, 2), dtype="float32")
                s = pts.sum(axis=1)
                rect[0] = pts[np.argmin(s)] # TL
                rect[3] = pts[np.argmax(s)] # BR
                diff = np.diff(pts, axis=1)
                rect[1] = pts[np.argmin(diff)] # TR
                rect[2] = pts[np.argmax(diff)] # BL
                return rect

        return None
