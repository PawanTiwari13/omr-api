import cv2
import numpy as np

class ImagePreprocessor:
    """
    Handles image preprocessing for OMR sheets: grayscale, noise reduction,
    thresholding, and deskewing.
    """

    @staticmethod
    def to_grayscale(image: np.ndarray) -> np.ndarray:
        if len(image.shape) == 2:
            return image
        return cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)

    @staticmethod
    def remove_noise(gray: np.ndarray, ksize: int = 3) -> np.ndarray:
        return cv2.GaussianBlur(gray, (ksize, ksize), 0)

    @staticmethod
    def apply_threshold(gray: np.ndarray, method: str = 'otsu') -> np.ndarray:
        """
        Returns binary inverted image where dark markings (pencil/pen) are white (255)
        and white paper background is black (0).
        """
        if method == 'otsu':
            # Invert so black bubbles become white
            _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
            return binary
        elif method == 'adaptive':
            binary = cv2.adaptiveThreshold(
                gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 15, 8
            )
            return binary
        else:
            _, binary = cv2.threshold(gray, 180, 255, cv2.THRESH_BINARY_INV)
            return binary

    @staticmethod
    def detect_skew_angle(gray: np.ndarray) -> float:
        """
        Estimates skew angle of the page using edges and minAreaRect on dominant contours.
        """
        edges = cv2.Canny(gray, 50, 150, apertureSize=3)
        lines = cv2.HoughLinesP(edges, 1, np.pi / 180, 100, minLineLength=100, maxLineGap=10)
        if lines is None:
            return 0.0

        angles = []
        for line in lines:
            pts = line.reshape(-1)
            if len(pts) < 4:
                continue
            x1, y1, x2, y2 = pts[0], pts[1], pts[2], pts[3]
            dx = float(x2 - x1)
            dy = float(y2 - y1)
            angle = np.degrees(np.arctan2(dy, dx))
            # Focus on near horizontal lines (-45 to 45)
            if -45 < angle < 45:
                angles.append(angle)
            elif angle > 45:
                angles.append(angle - 90)
            elif angle < -45:
                angles.append(angle + 90)

        if not angles:
            return 0.0
        return float(np.median(angles))

    @staticmethod
    def rotate_image(image: np.ndarray, angle: float) -> np.ndarray:
        """
        Rotates image around its center by angle degrees.
        """
        if abs(angle) < 0.2:
            return image
        h, w = image.shape[:2]
        center = (w // 2, h // 2)
        rot_mat = cv2.getRotationMatrix2D(center, angle, 1.0)
        rotated = cv2.warpAffine(image, rot_mat, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        return rotated
