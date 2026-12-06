import os
import cv2
import numpy as np
import fitz  # PyMuPDF

class DocumentConverter:
    """
    Handles loading images or converting PDF documents into numpy/OpenCV images.
    """

    @staticmethod
    def load_document_as_image(file_path: str, page_number: int = 0, dpi: int = 200) -> np.ndarray:
        """
        Loads an image from a path or extracts a page from a PDF as an OpenCV BGR image.
        """
        if not os.path.exists(file_path):
            raise FileNotFoundError(f"Input file not found: {file_path}")

        ext = os.path.splitext(file_path)[1].lower()

        if ext in ['.jpg', '.jpeg', '.png', '.bmp', '.tiff']:
            image = cv2.imread(file_path)
            if image is None:
                raise ValueError(f"Failed to decode image at {file_path}")
            return image

        elif ext == '.pdf':
            doc = fitz.open(file_path)
            if page_number >= len(doc):
                raise IndexError(f"Page {page_number} out of range for PDF with {len(doc)} pages")
            page = doc[page_number]
            # 72 points per inch standard, zoom factor: dpi / 72
            zoom = dpi / 72.0
            mat = fitz.Matrix(zoom, zoom)
            pix = page.get_pixmap(matrix=mat, alpha=False)
            
            # Convert pixmap to numpy array
            img_data = np.frombuffer(pix.samples, dtype=np.uint8)
            img = img_data.reshape((pix.height, pix.width, pix.n))
            if pix.n == 3:
                # RGB to BGR
                return cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
            elif pix.n == 1:
                return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
            return img
        else:
            raise ValueError(f"Unsupported file format: {ext}")

