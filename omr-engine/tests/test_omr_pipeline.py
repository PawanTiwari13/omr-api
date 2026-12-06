import os
import sys
import unittest
import json
import numpy as np

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from generator.omr_sheet_generator import OMRSheetGenerator
from alignment.sheet_aligner import SheetAligner
from bubble_detection.bubble_detector import BubbleDetector
from recognition.response_classifier import ResponseClassifier
from preprocessing.image_preprocessor import ImagePreprocessor
from qr_detection.qr_reader import QRCodeReader
from utils.pdf_converter import DocumentConverter

class TestOMRPipeline(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.test_dir = os.path.join(BASE_DIR, "..", "storage", "test_runs")
        os.makedirs(cls.test_dir, exist_ok=True)
        cls.generator = OMRSheetGenerator()
        cls.pdf_path = os.path.join(cls.test_dir, "test_template.pdf")
        cls.gen_res = cls.generator.generate(
            output_pdf_path=cls.pdf_path,
            exam_id="TEST-EXAM",
            exam_title="Unit Test Examination",
            set_code="A",
            sheet_code="TEST-001",
            total_questions=50
        )

    def test_01_template_generation(self):
        self.assertTrue(os.path.exists(self.gen_res["pdfPath"]))
        self.assertTrue(os.path.exists(self.gen_res["previewImagePath"]))
        self.assertTrue(os.path.exists(self.gen_res["layoutJsonPath"]))
        with open(self.gen_res["layoutJsonPath"], "r") as f:
            layout = json.load(f)
        self.assertEqual(layout["totalQuestions"], 50)
        self.assertEqual(len(layout["bubbleCenters"]), 50)

    def test_02_pdf_conversion(self):
        img = DocumentConverter.load_document_as_image(self.gen_res["pdfPath"], page_number=0)
        self.assertIsNotNone(img)
        self.assertEqual(len(img.shape), 3)
        self.assertGreater(img.shape[0], 1000)

    def test_03_qr_detection(self):
        img = DocumentConverter.load_document_as_image(self.gen_res["previewImagePath"])
        reader = QRCodeReader()
        info = reader.decode(img)
        self.assertTrue(info["found"])
        self.assertEqual(info["examId"], "TEST-EXAM")
        self.assertEqual(info["setCode"], "A")
        self.assertEqual(info["sheetCode"], "TEST-001")

    def test_04_fiducial_alignment(self):
        img = DocumentConverter.load_document_as_image(self.gen_res["previewImagePath"])
        aligner = SheetAligner()
        warped, is_aligned, diag = aligner.align(img)
        self.assertTrue(is_aligned)
        self.assertEqual(diag["method"], "fiducial_markers")
        self.assertEqual(warped.shape[0], 2339)
        self.assertEqual(warped.shape[1], 1654)

    def test_05_response_classification_logic(self):
        # 1. Single Clear
        res_single = ResponseClassifier.classify({'A': 0.05, 'B': 0.95, 'C': 0.02, 'D': 0.01})
        self.assertEqual(res_single["detectedAnswer"], "B")
        self.assertEqual(res_single["status"], "CLEAR")
        self.assertGreater(res_single["confidence"], 0.9)

        # 2. Empty (unanswered)
        res_empty = ResponseClassifier.classify({'A': 0.03, 'B': 0.02, 'C': 0.05, 'D': 0.04})
        self.assertEqual(res_empty["detectedAnswer"], "EMPTY")
        self.assertEqual(res_empty["status"], "CLEAR")

        # 3. Multiple filled
        res_multi = ResponseClassifier.classify({'A': 0.88, 'B': 0.85, 'C': 0.02, 'D': 0.01})
        self.assertEqual(res_multi["detectedAnswer"], "MULTI")
        self.assertEqual(res_multi["status"], "AMBIGUOUS")

        # 4. Lightly filled
        res_light = ResponseClassifier.classify({'A': 0.35, 'B': 0.08, 'C': 0.02, 'D': 0.01})
        self.assertEqual(res_light["detectedAnswer"], "A")
        self.assertEqual(res_light["status"], "AMBIGUOUS")

    def test_06_measured_recognition_accuracy(self):
        from main import action_simulate, action_process
        import argparse
        
        sim_path = os.path.join(self.test_dir, "test_clean_sim.png")
        sim_args = argparse.Namespace(
            template_image=self.gen_res["previewImagePath"],
            layout_file=self.gen_res["layoutJsonPath"],
            pattern="clean",
            rotate=0.0,
            output=sim_path
        )
        action_simulate(sim_args)

        with open(sim_path.replace(".png", "_gt.json"), "r") as f:
            ground_truth = json.load(f)

        # Capture output of process
        from io import StringIO
        old_stdout = sys.stdout
        sys.stdout = buffer = StringIO()

        proc_args = argparse.Namespace(
            input=sim_path,
            layout_file=self.gen_res["layoutJsonPath"]
        )
        action_process(proc_args)
        sys.stdout = old_stdout

        output_str = buffer.getvalue()
        # Find JSON payload
        json_start = output_str.find('{"success": true')
        self.assertNotEqual(json_start, -1)
        res = json.loads(output_str[json_start:])

        # Compare with ground truth
        correct_matches = 0
        total = len(ground_truth)
        for resp in res["responses"]:
            q_num = resp["questionNumber"]
            expected = ground_truth.get(str(q_num))
            actual = resp["detectedAnswer"]
            if expected == actual:
                correct_matches += 1

        accuracy = (correct_matches / total) * 100.0
        print(f"\n[BENCHMARK] Clean Test Sheet Recognition Accuracy: {accuracy:.2f}% ({correct_matches}/{total})")
        self.assertEqual(accuracy, 100.0)

if __name__ == "__main__":
    unittest.main()

