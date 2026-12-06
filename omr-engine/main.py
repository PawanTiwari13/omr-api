import sys
import os
import json
import argparse
import cv2
import numpy as np

# Ensure omr-engine directory is in sys.path
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from utils.pdf_converter import DocumentConverter
from preprocessing.image_preprocessor import ImagePreprocessor
from qr_detection.qr_reader import QRCodeReader
from alignment.sheet_aligner import SheetAligner
from bubble_detection.bubble_detector import BubbleDetector
from recognition.response_classifier import ResponseClassifier
from generator.omr_sheet_generator import OMRSheetGenerator

def action_generate(args):
    """
    Generates a printable OMR PDF sheet and its layout metadata JSON.
    """
    generator = OMRSheetGenerator()
    out_dir = args.output_dir or os.path.join(BASE_DIR, "..", "storage", "templates")
    os.makedirs(out_dir, exist_ok=True)

    sheet_code = args.sheet_code or f"OMR-{args.set_code}-001"
    pdf_filename = f"{args.exam_id}_{args.set_code}_{sheet_code}.pdf"
    pdf_path = os.path.join(out_dir, pdf_filename)

    res = generator.generate(
        output_pdf_path=pdf_path,
        exam_id=args.exam_id,
        exam_title=args.exam_title or "SMART OMR EVALUATION ASSESSMENT",
        institute_name=args.institute_name or "NATIONAL ASSESSMENT COUNCIL",
        set_code=args.set_code,
        sheet_code=sheet_code,
        total_questions=args.total_questions,
        student_roll=args.student_roll or ""
    )

    result_payload = {
        "success": True,
        "action": "generate",
        "pdfPath": os.path.abspath(res["pdfPath"]),
        "previewImagePath": os.path.abspath(res["previewImagePath"]),
        "layoutJsonPath": os.path.abspath(res["layoutJsonPath"]),
        "sheetCode": sheet_code,
        "setCode": args.set_code,
        "examId": args.exam_id,
        "totalQuestions": args.total_questions
    }
    print(json.dumps(result_payload))
    return 0

def action_process(args):
    """
    Processes an uploaded OMR sheet (PDF or Image).
    Performs preprocessing, QR reading, alignment, bubble detection, response classification.
    """
    input_path = args.input
    if not os.path.exists(input_path):
        err = {"success": False, "error": f"Input file not found: {input_path}"}
        print(json.dumps(err))
        return 1

    try:
        skew_angle = 0.0
        # Step 1: Load image or convert PDF page 0
        raw_image = DocumentConverter.load_document_as_image(input_path, page_number=0, dpi=200)

        # Step 2: Sheet Alignment via 4 corner fiducial markers (handles rotation, scale, perspective)
        aligner = SheetAligner()
        aligned_image, is_aligned, align_diag = aligner.align(raw_image)

        # Fallback if fiducials not found: try Hough deskewing first then re-align
        if not is_aligned:
            gray_raw = ImagePreprocessor.to_grayscale(raw_image)
            skew_angle = ImagePreprocessor.detect_skew_angle(gray_raw)
            if abs(skew_angle) > 0.5:
                deskewed = ImagePreprocessor.rotate_image(raw_image, -skew_angle)
                aligned_image, is_aligned, align_diag = aligner.align(deskewed)

        # Step 3: QR Detection (on aligned image or raw image)
        qr_reader = QRCodeReader()
        qr_info = qr_reader.decode(aligned_image)
        if not qr_info.get("found"):
            # Also try QR on raw image
            qr_info = qr_reader.decode(raw_image)

        # Preprocess aligned image for bubble detection
        gray_aligned = ImagePreprocessor.to_grayscale(aligned_image)
        denoised_gray = ImagePreprocessor.remove_noise(gray_aligned)
        binary_inv = ImagePreprocessor.apply_threshold(denoised_gray, method="otsu")

        # Step 5: Locate bubble centers
        # If layout file is provided or found, load it; otherwise generate standard grid
        bubble_centers = {}
        total_questions = qr_info.get("totalQuestions") or 50

        layout_path = args.layout_file
        if not layout_path and qr_info.get("examId") and qr_info.get("setCode"):
            # Check for candidate layout files in storage
            cand_layout = os.path.join(BASE_DIR, "..", "storage", "templates", f"{qr_info['examId']}_{qr_info['setCode']}_layout.json")
            if os.path.exists(cand_layout):
                layout_path = cand_layout

        if layout_path and os.path.exists(layout_path):
            with open(layout_path, "r") as f:
                layout_meta = json.load(f)
                bubble_centers = layout_meta.get("bubbleCenters", {})
                total_questions = layout_meta.get("totalQuestions", total_questions)

        if not bubble_centers:
            # Fallback: compute canonical layout dynamically using OMRSheetGenerator logic
            gen = OMRSheetGenerator()
            # Calculate standard coordinates
            m_x = 25.0
            info_x = m_x + 18.0 + 15
            box_y = gen.page_h - 138
            num_cols = 2 if total_questions <= 50 else 4
            questions_per_col = (total_questions + num_cols - 1) // num_cols
            col_w = (gen.page_w - 2 * info_x) / num_cols
            start_y = box_y - 25
            row_step = min(22.0, max(14.0, (start_y - 65) / float(questions_per_col + 1)))
            options = ["A", "B", "C", "D"]
            opt_spacing = 15.0

            for q in range(1, total_questions + 1):
                col_idx = (q - 1) // questions_per_col
                row_idx = (q - 1) % questions_per_col
                c_left = info_x + (col_idx * col_w)
                row_y = start_y - (row_idx * row_step)
                bubble_centers[str(q)] = {}
                for opt_idx, opt in enumerate(options):
                    bx = c_left + 36 + (opt_idx * opt_spacing)
                    by = row_y
                    px_x, px_y = gen._pt_to_px(bx, by)
                    bubble_centers[str(q)][opt] = (px_x, px_y)

        # Step 6: Measure and classify responses
        bubble_detector = BubbleDetector(bubble_radius=14)
        responses = []
        annotated_img = aligned_image.copy()

        ambiguous_count = 0
        unanswered_count = 0

        for q_num in range(1, total_questions + 1):
            q_key = str(q_num)
            q_options = bubble_centers.get(q_key, {})
            if not q_options:
                continue

            fills = bubble_detector.evaluate_question_bubbles(binary_inv, denoised_gray, q_options)
            classification = ResponseClassifier.classify(fills)

            ans = classification["detectedAnswer"]
            status = classification["status"]
            conf = classification["confidence"]
            warning = classification["warning"]

            if status == "AMBIGUOUS":
                ambiguous_count += 1
            if ans == "EMPTY":
                unanswered_count += 1

            # Draw visual annotation on debug image
            for opt_char, (bx, by) in q_options.items():
                pt = (int(bx), int(by))
                opt_fill = fills.get(opt_char, 0.0)

                if opt_char == ans and status == "CLEAR":
                    # Green circle around selected answer
                    cv2.circle(annotated_img, pt, 15, (0, 180, 0), 3)
                elif status == "AMBIGUOUS" and opt_fill >= 0.25:
                    # Orange / Red circle around ambiguous / multiple markings
                    cv2.circle(annotated_img, pt, 15, (0, 140, 255), 3)

            responses.append({
                "questionNumber": q_num,
                "detectedAnswer": ans,
                "confidence": conf,
                "fillPercentages": fills,
                "status": status,
                "warning": warning
            })

        # Save annotated debug image
        out_debug_dir = os.path.join(BASE_DIR, "..", "storage", "extracted")
        os.makedirs(out_debug_dir, exist_ok=True)
        base_name = os.path.splitext(os.path.basename(input_path))[0]
        annotated_path = os.path.join(out_debug_dir, f"{base_name}_annotated.png")
        cv2.imwrite(annotated_path, annotated_img)

        output_payload = {
            "success": True,
            "action": "process",
            "sheetMetadata": {
                "examId": qr_info.get("examId"),
                "setCode": qr_info.get("setCode") or "A",
                "sheetCode": qr_info.get("sheetCode"),
                "qrFound": qr_info.get("found", False),
                "totalQuestions": total_questions
            },
            "alignment": {
                "aligned": is_aligned,
                "method": align_diag.get("method"),
                "detectedSkewDegrees": round(float(skew_angle), 2)
            },
            "summary": {
                "totalQuestions": total_questions,
                "evaluatedCount": len(responses),
                "ambiguousCount": ambiguous_count,
                "unansweredCount": unanswered_count
            },
            "responses": responses,
            "annotatedImagePath": os.path.abspath(annotated_path)
        }

        print(json.dumps(output_payload))
        return 0

    except Exception as e:
        import traceback
        err_res = {
            "success": False,
            "error": str(e),
            "traceback": traceback.format_exc()
        }
        print(json.dumps(err_res))
        return 1

def action_simulate(args):
    """
    Simulates a student marking an OMR sheet for automated testing and verification.
    Takes a generated blank PNG template and paints filled bubbles according to test cases:
      - clean: Perfectly filled bubbles matching ground truth
      - light: Lightly filled bubbles (tests ambiguous threshold)
      - multi: Multiple bubbles filled on select questions
      - rotated: Rotates the sheet by N degrees to test deskewing/fiducials
    """
    template_img_path = args.template_image
    layout_json_path = args.layout_file

    if not os.path.exists(template_img_path) or not os.path.exists(layout_json_path):
        print(json.dumps({"success": False, "error": "Template image or layout file not found"}))
        return 1

    with open(layout_json_path, "r") as f:
        layout = json.load(f)

    img = cv2.imread(template_img_path)
    centers = layout.get("bubbleCenters", {})
    ground_truth = {}
    options = ["A", "B", "C", "D"]

    pattern = args.pattern or "clean" # clean, light, multi, mixed
    rotation_angle = float(args.rotate or 0.0)

    for q_num_str, q_opts in centers.items():
        q_int = int(q_num_str)
        
        # Decide answer
        # Default cycle: A, B, C, D, A, B, C, D...
        chosen_opt = options[(q_int - 1) % 4]
        
        if pattern == "clean":
            ground_truth[q_int] = chosen_opt
            # Dark pencil/pen marking
            pt = (int(q_opts[chosen_opt][0]), int(q_opts[chosen_opt][1]))
            cv2.circle(img, pt, 11, (20, 20, 20), -1)

        elif pattern == "light":
            # Leave some unanswered, lightly mark others
            if q_int % 5 == 0:
                ground_truth[q_int] = "EMPTY"
            else:
                ground_truth[q_int] = chosen_opt
                pt = (int(q_opts[chosen_opt][0]), int(q_opts[chosen_opt][1]))
                # Lighter / imperfect fill (gray)
                cv2.circle(img, pt, 8, (120, 120, 120), -1)

        elif pattern == "mixed":
            # Real-world mix: some clean, some empty, some multiple, some light
            if q_int in [10, 25]:
                # Empty
                ground_truth[q_int] = "EMPTY"
            elif q_int in [5, 15]:
                # Multiple
                ground_truth[q_int] = "MULTI"
                pt1 = (int(q_opts["A"][0]), int(q_opts["A"][1]))
                pt2 = (int(q_opts["B"][0]), int(q_opts["B"][1]))
                cv2.circle(img, pt1, 11, (15, 15, 15), -1)
                cv2.circle(img, pt2, 11, (20, 20, 20), -1)
            elif q_int in [8, 18]:
                # Light fill
                ground_truth[q_int] = chosen_opt
                pt = (int(q_opts[chosen_opt][0]), int(q_opts[chosen_opt][1]))
                cv2.circle(img, pt, 7, (130, 130, 130), -1)
            else:
                ground_truth[q_int] = chosen_opt
                pt = (int(q_opts[chosen_opt][0]), int(q_opts[chosen_opt][1]))
                cv2.circle(img, pt, 11, (20, 20, 20), -1)

    # Apply rotation if specified
    if abs(rotation_angle) > 0.01:
        img = ImagePreprocessor.rotate_image(img, rotation_angle)

    out_sim_path = args.output or os.path.join(BASE_DIR, "..", "storage", "submissions", f"simulated_{pattern}.png")
    os.makedirs(os.path.dirname(os.path.abspath(out_sim_path)), exist_ok=True)
    cv2.imwrite(out_sim_path, img)

    out_gt_path = out_sim_path.replace(".png", "_gt.json")
    with open(out_gt_path, "w") as f:
        json.dump(ground_truth, f, indent=2)

    res = {
        "success": True,
        "action": "simulate",
        "pattern": pattern,
        "rotationAngle": rotation_angle,
        "simulatedImagePath": os.path.abspath(out_sim_path),
        "groundTruthPath": os.path.abspath(out_gt_path),
        "groundTruth": ground_truth
    }
    print(json.dumps(res))
    return 0

def main():
    parser = argparse.ArgumentParser(description="Smart OMR Python Recognition & Generation Engine")
    subparsers = parser.add_subparsers(dest="action", help="Action to perform")

    # Generate parser
    gen_p = subparsers.add_parser("generate", help="Generate OMR printable template PDF and layout JSON")
    gen_p.add_argument("--output-dir", type=str, help="Directory to save generated template")
    gen_p.add_argument("--exam-id", type=str, default="EXAM-2026", help="Examination Identifier")
    gen_p.add_argument("--exam-title", type=str, default="SMART OMR DEMONSTRATION ASSESSMENT")
    gen_p.add_argument("--institute-name", type=str, default="NATIONAL ASSESSMENT COUNCIL")
    gen_p.add_argument("--set-code", type=str, default="A", help="Paper set code (A, B, C, D)")
    gen_p.add_argument("--sheet-code", type=str, default="OMR-2026-A-001", help="Unique Sheet Identifier")
    gen_p.add_argument("--total-questions", type=int, default=50, help="Number of questions (50, 100, 180, 200)")
    gen_p.add_argument("--student-roll", type=str, default="", help="Student Roll Number if personalized")

    # Process parser
    proc_p = subparsers.add_parser("process", help="Process an uploaded OMR sheet")
    proc_p.add_argument("--input", required=True, type=str, help="Path to input image or PDF file")
    proc_p.add_argument("--layout-file", type=str, help="Optional path to coordinate layout JSON file")

    # Simulate parser
    sim_p = subparsers.add_parser("simulate", help="Simulate student-filled OMR sheet for testing")
    sim_p.add_argument("--template-image", required=True, type=str, help="Path to template PNG image")
    sim_p.add_argument("--layout-file", required=True, type=str, help="Path to template layout JSON")
    sim_p.add_argument("--pattern", default="clean", choices=["clean", "light", "multi", "mixed"])
    sim_p.add_argument("--rotate", default=0.0, type=float, help="Degrees to rotate")
    sim_p.add_argument("--output", type=str, help="Output path for simulated image")

    args = parser.parse_args()

    if args.action == "generate":
        sys.exit(action_generate(args))
    elif args.action == "process":
        sys.exit(action_process(args))
    elif args.action == "simulate":
        sys.exit(action_simulate(args))
    else:
        parser.print_help()
        sys.exit(1)

if __name__ == "__main__":
    main()
