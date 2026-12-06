import os
import json
import qrcode
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib import colors
import fitz # PyMuPDF to render preview image

class OMRSheetGenerator:
    """
    Generates standardized, printable A4 OMR Sheets with exact fiducials, QR code,
    roll number section, and bubble grid. Exports both PDF and coordinate metadata JSON.
    """

    def __init__(self, canonical_width: int = 1654, canonical_height: int = 2339):
        # A4 standard in ReportLab points: 595.27 x 841.89
        self.page_w, self.page_h = A4
        self.pixel_w = canonical_width
        self.pixel_h = canonical_height
        self.scale_x = self.pixel_w / self.page_w
        self.scale_y = self.pixel_h / self.page_h

    def _pt_to_px(self, pt_x: float, pt_y: float) -> tuple:
        """
        Converts ReportLab bottom-left points to top-left image pixels in canonical space.
        """
        px_x = pt_x * self.scale_x
        px_y = (self.page_h - pt_y) * self.scale_y
        return (round(px_x, 1), round(px_y, 1))

    def generate(
        self,
        output_pdf_path: str,
        exam_id: str = "EXAM-2026",
        exam_title: str = "SMART OMR DEMONSTRATION EXAMINATION",
        institute_name: str = "NATIONAL INSTITUTE OF ASSESSMENT",
        set_code: str = "A",
        sheet_code: str = "OMR-2026-001",
        total_questions: int = 50,
        student_roll: str = ""
    ) -> dict:
        """
        Builds the PDF, generates QR code, draws layout, computes exact bubble centers,
        and saves coordinate layout JSON alongside the PDF.
        """
        os.makedirs(os.path.dirname(os.path.abspath(output_pdf_path)), exist_ok=True)
        layout_json_path = output_pdf_path.replace(".pdf", "_layout.json")
        preview_img_path = output_pdf_path.replace(".pdf", ".png")

        # 1. Generate QR Code image temp
        qr_data = json.dumps({
            "examId": exam_id,
            "setCode": set_code,
            "sheetCode": sheet_code,
            "totalQuestions": total_questions
        })
        qr = qrcode.QRCode(
            version=1,
            error_correction=qrcode.constants.ERROR_CORRECT_M,
            box_size=4,
            border=1
        )
        qr.add_data(qr_data)
        qr.make(fit=True)
        qr_img = qr.make_image(fill_color="black", back_color="white")
        temp_qr_path = output_pdf_path + ".temp_qr.png"
        qr_img.save(temp_qr_path)

        # 2. Setup ReportLab Canvas
        c = canvas.Canvas(output_pdf_path, pagesize=A4)
        c.setLineWidth(1)

        # Margin and corner marker definitions in points
        # 70px / scale_x ~ 25 points
        m_x = 25.0
        m_y = 25.0
        marker_size = 18.0 # ~50 pixels wide solid black square

        # Draw 4 Corner Fiducial Markers
        c.setFillColor(colors.black)
        # Top-Left (in PDF: x=m_x, y=page_h - m_y - marker_size)
        c.rect(m_x, self.page_h - m_y - marker_size, marker_size, marker_size, fill=1, stroke=0)
        # Top-Right
        c.rect(self.page_w - m_x - marker_size, self.page_h - m_y - marker_size, marker_size, marker_size, fill=1, stroke=0)
        # Bottom-Left
        c.rect(m_x, m_y, marker_size, marker_size, fill=1, stroke=0)
        # Bottom-Right
        c.rect(self.page_w - m_x - marker_size, m_y, marker_size, marker_size, fill=1, stroke=0)

        # Draw Header
        c.setFont("Helvetica-Bold", 14)
        c.drawCentredString(self.page_w / 2.0, self.page_h - 45, institute_name.upper())

        c.setFont("Helvetica-Bold", 12)
        c.drawCentredString(self.page_w / 2.0, self.page_h - 62, exam_title)

        c.setFont("Helvetica", 9)
        c.drawCentredString(self.page_w / 2.0, self.page_h - 76, "USE BLUE OR BLACK BALLPOINT PEN ONLY • DARKEN THE BUBBLES COMPLETELY")

        # Draw QR Code on top-right
        qr_draw_size = 68
        qr_draw_x = self.page_w - m_x - marker_size - qr_draw_size - 8
        qr_draw_y = self.page_h - 100
        c.drawImage(temp_qr_path, qr_draw_x, qr_draw_y, width=qr_draw_size, height=qr_draw_size)

        # Draw Sheet Info Box on top-left
        c.setFont("Helvetica-Bold", 9)
        info_x = m_x + marker_size + 15
        info_y = self.page_h - 50
        c.drawString(info_x, info_y, f"SET CODE: {set_code}")
        c.drawString(info_x, info_y - 14, f"SHEET ID: {sheet_code}")
        c.drawString(info_x, info_y - 28, f"TOTAL QUESTIONS: {total_questions}")
        if student_roll:
            c.drawString(info_x, info_y - 42, f"ROLL NO: {student_roll}")

        # Draw Student Details Box
        box_y = self.page_h - 138
        c.setStrokeColor(colors.black)
        c.rect(info_x, box_y, self.page_w - (2 * info_x), 32, fill=0, stroke=1)
        c.setFont("Helvetica", 8)
        c.drawString(info_x + 8, box_y + 18, "STUDENT NAME: _________________________________________")
        c.drawString(info_x + 8, box_y + 6,  "ROLL NUMBER:  [ ___ ][ ___ ][ ___ ][ ___ ][ ___ ][ ___ ]")
        c.drawString(self.page_w - info_x - 170, box_y + 10, "INVIGILATOR SIGNATURE: ___________")

        # Layout question bubble columns
        # Determine columns: <= 50 -> 2 columns; <= 100 -> 3 or 4 columns; etc.
        if total_questions <= 50:
            num_cols = 2
        elif total_questions <= 100:
            num_cols = 4
        else:
            num_cols = 4

        questions_per_col = (total_questions + num_cols - 1) // num_cols
        bubble_centers = {} # { "1": {"A": (px_x, px_y), "B": ...}, ... }

        col_w = (self.page_w - 2 * info_x) / num_cols
        start_y = box_y - 25
        row_step = min(22.0, max(14.0, (start_y - 65) / float(questions_per_col + 1)))
        bubble_pt_radius = 4.5
        bubble_px_radius = bubble_pt_radius * self.scale_x

        options = ["A", "B", "C", "D"]
        opt_spacing = 15.0 # pt between bubble centers

        for q in range(1, total_questions + 1):
            col_idx = (q - 1) // questions_per_col
            row_idx = (q - 1) % questions_per_col
            
            c_left = info_x + (col_idx * col_w)
            row_y = start_y - (row_idx * row_step)

            # Draw Question Number
            c.setFont("Helvetica-Bold", 8)
            c.drawRightString(c_left + 22, row_y - 3, f"{q}.")

            bubble_centers[str(q)] = {}

            # Draw A, B, C, D bubbles
            for opt_idx, opt in enumerate(options):
                bx = c_left + 36 + (opt_idx * opt_spacing)
                by = row_y

                # Draw circle
                c.setLineWidth(0.8)
                c.circle(bx, by, bubble_pt_radius, stroke=1, fill=0)

                # Draw option letter inside bubble
                c.setFont("Helvetica", 6)
                c.drawCentredString(bx, by - 2, opt)

                # Compute canonical pixel center
                px_x, px_y = self._pt_to_px(bx, by)
                bubble_centers[str(q)][opt] = (px_x, px_y)

        # Draw Bottom Instructions
        c.setFont("Helvetica", 7)
        c.drawCentredString(self.page_w / 2.0, 40, "PROPRIETARY SMART OMR EVALUATION TEMPLATE • DO NOT FOLD OR TEAR THIS SHEET")

        # Finalize PDF
        c.showPage()
        c.save()

        # Clean up temp QR
        if os.path.exists(temp_qr_path):
            os.remove(temp_qr_path)

        # Render preview PNG of page 1 using PyMuPDF
        doc = fitz.open(output_pdf_path)
        page = doc[0]
        # Render at exact canonical resolution (200 DPI zoom: 200/72 ~ 2.777)
        mat = fitz.Matrix(self.scale_x, self.scale_y)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        pix.save(preview_img_path)
        doc.close()

        # Build coordinate layout metadata
        layout_data = {
            "examId": exam_id,
            "setCode": set_code,
            "sheetCode": sheet_code,
            "totalQuestions": total_questions,
            "canonicalDimensions": [self.pixel_w, self.pixel_h],
            "bubbleRadius": round(bubble_px_radius, 2),
            "fiducials": {
                "TL": [94.5, 94.5],
                "TR": [self.pixel_w - 94.5, 94.5],
                "BL": [94.5, self.pixel_h - 94.5],
                "BR": [self.pixel_w - 94.5, self.pixel_h - 94.5]
            },
            "bubbleCenters": bubble_centers
        }

        with open(layout_json_path, "w") as f:
            json.dump(layout_data, f, indent=2)

        return {
            "pdfPath": output_pdf_path,
            "previewImagePath": preview_img_path,
            "layoutJsonPath": layout_json_path,
            "metadata": layout_data
        }
