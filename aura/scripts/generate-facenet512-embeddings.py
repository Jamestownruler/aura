#!/usr/bin/env python3
"""
Generate FaceNet512 embeddings from face images using TensorFlow Lite.
This script processes images from Face-Images directory and generates 512-dim embeddings.
"""

import argparse
import csv
import json
import os
import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import tensorflow as tf
from PIL import Image


def normalize_text(text: str) -> str:
    """Normalize text for matching."""
    if not text:
        return ''
    text = str(text).strip().lower()
    text = re.sub(r'\s+', ' ', text)
    text = re.sub(r'[\u2018\u2019\u201c\u201d]', '', text)
    return text


def parse_csv(csv_path: str) -> List[Dict[str, str]]:
    """Parse CSV file and return list of dictionaries."""
    rows = []
    try:
        with open(csv_path, 'r', encoding='utf-8') as f:
            reader = csv.DictReader(f)
            for row in reader:
                # Normalize keys
                normalized_row = {normalize_text(k): v.strip() if v else '' for k, v in row.items()}
                rows.append(normalized_row)
    except Exception as e:
        print(f"Error reading CSV file: {e}")
        sys.exit(1)
    
    return rows


def get_field_name(record: Dict[str, str], possible_names: List[str]) -> Optional[str]:
    """Find the first matching field name from possible names."""
    for name in possible_names:
        normalized_name = normalize_text(name)
        if normalized_name in record:
            return normalized_name
    return None


def get_last_name_candidates(full_name: str) -> List[str]:
    """Extract last name candidates from full name."""
    normalized = normalize_text(full_name).replace(',', '')
    words = [w for w in normalized.split(' ') if w]
    
    if not words:
        return []
    
    if ',' in full_name:
        # For "Last, First" format, take the first word(s) before comma
        last_part = full_name.split(',')[0].strip()
        normalized_last = normalize_text(last_part)
        return [normalized_last, normalized_last.replace(' ', '')]
    
    # For "First Last" format, take the last word(s)
    prefix_last_names = ['de', 'del', 'dela', 'san', 'la', 'las', 'los']
    if len(words) >= 2:
        penultimate = words[-2]
        if penultimate in prefix_last_names:
            compound = ' '.join(words[-2:])
            return [compound, compound.replace(' ', ''), words[-1]]
    
    last_word = words[-1]
    return [last_word, ' '.join(words[-2:])] if len(words) >= 2 else [last_word]


def build_image_map(image_dir: str) -> Dict[str, str]:
    """Build a mapping of normalized names to image file paths."""
    image_map = {}
    try:
        for file_name in os.listdir(image_dir):
            file_path = os.path.join(image_dir, file_name)
            if os.path.isfile(file_path):
                ext = os.path.splitext(file_name)[1].lower()
                if ext in ['.jpg', '.jpeg', '.png', '.webp']:
                    base_name = os.path.splitext(file_name)[0]
                    normalized = normalize_text(base_name)
                    if normalized:
                        image_map[normalized] = file_name
    except Exception as e:
        print(f"Error reading image directory: {e}")
        sys.exit(1)
    
    return image_map


def match_image(last_name_candidates: List[str], image_map: Dict[str, str]) -> Optional[str]:
    """Find matching image file for last name candidates."""
    for candidate in last_name_candidates:
        if candidate in image_map:
            return image_map[candidate]
    return None


def load_tflite_model(model_path: str) -> tf.lite.Interpreter:
    """Load TensorFlow Lite model."""
    if not os.path.exists(model_path):
        raise FileNotFoundError(f"Model file not found: {model_path}")
    
    print(f"Loading FaceNet model from {model_path}...")
    
    try:
        interpreter = tf.lite.Interpreter(model_path=model_path)
        interpreter.allocate_tensors()
        print("Model loaded successfully")
        return interpreter
    except Exception as e:
        raise RuntimeError(f"Failed to load TFLite model: {e}")


def preprocess_image(image_path: str, target_size: Tuple[int, int] = (160, 160)) -> np.ndarray:
    """Preprocess image for FaceNet model."""
    try:
        img = Image.open(image_path)
        
        # Convert to RGB if necessary
        if img.mode != 'RGB':
            img = img.convert('RGB')
        
        # Resize to target size
        img = img.resize(target_size, Image.LANCZOS)
        
        # Convert to numpy array and normalize
        img_array = np.array(img, dtype=np.float32)
        
        # Normalize to [-1, 1] range (FaceNet standard)
        img_array = (img_array - 127.5) / 127.5
        
        # Add batch dimension: (1, 160, 160, 3)
        img_array = np.expand_dims(img_array, axis=0)
        
        return img_array
    except Exception as e:
        raise RuntimeError(f"Error preprocessing image {image_path}: {e}")


def extract_embedding(interpreter: tf.lite.Interpreter, image_array: np.ndarray) -> np.ndarray:
    """Extract face embedding from preprocessed image."""
    try:
        # Get input and output details
        input_details = interpreter.get_input_details()
        output_details = interpreter.get_output_details()
        
        # Set input tensor
        interpreter.set_tensor(input_details[0]['index'], image_array)
        
        # Run inference
        interpreter.invoke()
        
        # Get output tensor
        embedding = interpreter.get_tensor(output_details[0]['index'])
        
        # Remove batch dimension if present
        if len(embedding.shape) > 1:
            embedding = embedding[0]
        
        return embedding
    except Exception as e:
        raise RuntimeError(f"Error extracting embedding: {e}")


def main():
    # Set UTF-8 encoding for output
    if sys.platform == 'win32':
        import codecs
        sys.stdout = codecs.getwriter('utf-8')(sys.stdout.buffer, 'strict')
        sys.stderr = codecs.getwriter('utf-8')(sys.stderr.buffer, 'strict')
    
    parser = argparse.ArgumentParser(
        description='Generate FaceNet512 embeddings from face images',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  python generate-facenet512-embeddings.py --roster ./necessery/roster.csv --images "./Face-Images" --output ./betelgeuse-embeddings-facenet512.json
  python generate-facenet512-embeddings.py --roster ./necessery/roster.csv --images "./Face-Images" --model ./assets/facenet.tflite
        """
    )
    
    parser.add_argument('--roster', required=True, help='Path to CSV roster file')
    parser.add_argument('--images', required=True, help='Path to directory containing face images')
    parser.add_argument('--output', default='./betelgeuse-embeddings-python.json', 
                        help='Output JSON file path for embeddings')
    parser.add_argument('--model', default='./assets/facenet.tflite',
                        help='Path to FaceNet TFLite model')
    
    args = parser.parse_args()
    
    # Validate inputs
    if not os.path.exists(args.roster):
        print(f"Error: Roster file not found: {args.roster}")
        sys.exit(1)
    
    if not os.path.isdir(args.images):
        print(f"Error: Images directory not found: {args.images}")
        sys.exit(1)
    
    if not os.path.exists(args.model):
        print(f"Error: Model file not found: {args.model}")
        sys.exit(1)
    
    # Parse roster
    print(f"Parsing roster from {args.roster}...")
    roster = parse_csv(args.roster)
    if not roster:
        print("Error: Roster is empty or invalid")
        sys.exit(1)
    
    print(f"Found {len(roster)} students in roster")
    
    # Build image map
    print(f"Building image map from {args.images}...")
    image_map = build_image_map(args.images)
    print(f"Found {len(image_map)} images")
    
    # Find required fields
    first_record = roster[0]
    lrn_field = get_field_name(first_record, ['lrn', 'student_lrn', 'id'])
    name_field = get_field_name(first_record, ['name', 'full_name', 'student_name'])
    gender_field = get_field_name(first_record, ['gender', 'sex'])
    
    if not lrn_field or not name_field or not gender_field:
        print("Error: Roster CSV must include headers: lrn, name, gender")
        sys.exit(1)
    
    print(f"Using fields: lrn={lrn_field}, name={name_field}, gender={gender_field}")
    
    # Match students to images
    matched_students = []
    unmatched = []
    
    for record in roster:
        lrn = record[lrn_field]
        name = record[name_field]
        gender = record[gender_field].upper() if record[gender_field] else 'UNKNOWN'
        
        if not lrn or not name:
            unmatched.append({
                'reason': 'Missing lrn or name',
                'record': record
            })
            continue
        
        last_name_candidates = get_last_name_candidates(name)
        matched_image = match_image(last_name_candidates, image_map)
        
        if matched_image:
            matched_students.append({
                'lrn': lrn,
                'name': name,
                'gender': gender,
                'image_file': os.path.join(args.images, matched_image)
            })
        else:
            unmatched.append({
                'reason': 'No matching image file found',
                'lrn': lrn,
                'name': name,
                'candidates': last_name_candidates
            })
    
    print(f"Matched {len(matched_students)} students to images")
    if unmatched:
        print(f"Warning: {len(unmatched)} students could not be matched to images")
    
    # Load TFLite model
    interpreter = load_tflite_model(args.model)
    
    # Generate embeddings
    embeddings = {}
    print("Generating embeddings...")
    
    for i, student in enumerate(matched_students, 1):
        try:
            print(f"[{i}/{len(matched_students)}] Processing {student['lrn']} ({student['name']})...")
            
            # Preprocess image
            image_array = preprocess_image(student['image_file'])
            
            # Extract embedding
            embedding = extract_embedding(interpreter, image_array)
            
            # Validate embedding dimension
            if len(embedding) != 512:
                print(f"Warning: Expected 512-dim embedding, got {len(embedding)}-dim")
            
            # Convert to list for JSON serialization
            embedding_list = embedding.tolist()
            
            embeddings[student['lrn']] = embedding_list
            print(f"[OK] Generated embedding for {student['lrn']} ({student['name']})")
            
        except Exception as e:
            print(f"[FAIL] Failed to generate embedding for {student['lrn']} ({student['name']}): {e}")
    
    print(f"Successfully generated embeddings for {len(embeddings)} students")
    
    # Save embeddings to JSON
    try:
        with open(args.output, 'w', encoding='utf-8') as f:
            json.dump(embeddings, f, indent=2)
        print(f"Embeddings saved to {args.output}")
    except Exception as e:
        print(f"Error saving embeddings: {e}")
        sys.exit(1)
    
    # Save unmatched records if any
    if unmatched:
        unmatched_path = args.output.replace('.json', '-unmatched.json')
        try:
            with open(unmatched_path, 'w', encoding='utf-8') as f:
                json.dump(unmatched, f, indent=2)
            print(f"Unmatched records saved to {unmatched_path}")
        except Exception as e:
            print(f"Warning: Could not save unmatched records: {e}")
    
    print("Done!")


if __name__ == '__main__':
    main()