#!/usr/bin/env python3
import os, json, sys, argparse, numpy as np, csv
from PIL import Image
from tensorflow.lite.python import interpreter as tflite_interpreter

def normalize_text(text):
    return str(text or '').strip().lower()

def parse_csv(csv_path):
    rows = []
    with open(csv_path, 'r', encoding='utf-8') as f:
        reader = csv.reader(f)
        headers = [normalize_text(h) for h in next(reader)]
        for values in reader:
            if len(values) != len(headers):
                continue
            record = dict(zip(headers, values))
            rows.append(record)
    return rows

def extract_last_name(full_name):
    """Extract last name from 'LastName, FirstName' format"""
    if ',' in full_name:
        return full_name.split(',')[0].strip()
    return full_name.strip()

def find_image_file(full_name, image_dir):
    """Find image by exact last name match"""
    if not os.path.isdir(image_dir):
        return None
    last_name = extract_last_name(full_name)
    norm_last = normalize_text(last_name)
    for fname in os.listdir(image_dir):
        if fname.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')):
            norm_fname = normalize_text(os.path.splitext(fname)[0])
            if norm_fname == norm_last:
                return os.path.join(image_dir, fname)
    return None

def load_facenet_model(model_path):
    if not os.path.exists(model_path):
        raise FileNotFoundError(f"Model not found: {model_path}")
    interpreter = tflite_interpreter.Interpreter(model_path=model_path)
    interpreter.allocate_tensors()
    return interpreter

def preprocess_image(image_path, target_size=160):
    img = Image.open(image_path).convert('RGB')
    img = img.resize((target_size, target_size), Image.LANCZOS)
    img_array = np.array(img, dtype=np.float32)
    return (img_array - 127.5) / 127.5

def extract_embedding(interpreter, image_path):
    img_array = preprocess_image(image_path)
    input_details = interpreter.get_input_details()
    output_details = interpreter.get_output_details()
    input_data = np.expand_dims(img_array, axis=0).astype(np.float32)
    interpreter.set_tensor(input_details[0]['index'], input_data)
    interpreter.invoke()
    output_data = interpreter.get_tensor(output_details[0]['index'])
    emb = np.array(output_data[0], dtype=np.float32)
    # L2-normalize embedding to unit length to make distance/similarity metrics stable
    norm = np.linalg.norm(emb)
    if norm > 0:
        emb = emb / norm
    return emb.tolist()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--roster', required=True)
    parser.add_argument('--face-images', required=True)
    parser.add_argument('--model', default='./assets/facenet.tflite')
    parser.add_argument('--output', default='./embeddings.json')
    args = parser.parse_args()
    
    print(f"Loading model from {args.model}...")
    interpreter = load_facenet_model(args.model)
    
    print(f"Reading roster from {args.roster}...")
    roster = parse_csv(args.roster)
    print(f"Loaded {len(roster)} entries\n")
    
    embeddings_data = {}
    for record in roster:
        lrn = record.get('lrn', record.get('id', '')).strip()
        name = record.get('name', '').strip()
        if not lrn or not name:
            print(f"SKIP: Missing lrn or name")
            continue
        last_name = extract_last_name(name)
        image_path = find_image_file(name, args.face_images)
        if not image_path:
            print(f"WARN: No image for {lrn} ({last_name})")
            embeddings_data[lrn] = None
            continue
        print(f"OK: {lrn} ({last_name}) -> {os.path.basename(image_path)}")
        try:
            embedding = extract_embedding(interpreter, image_path)
            embeddings_data[lrn] = embedding
            print(f"    Generated embedding (128-dim vector)")
        except Exception as e:
            print(f"    ERROR: {e}")
            embeddings_data[lrn] = None
    
    print(f"\nSaving to {args.output}...")
    with open(args.output, 'w') as f:
        json.dump(embeddings_data, f, indent=2)
    count = sum(1 for e in embeddings_data.values() if e)
    print(f"Done! Generated {count} real embeddings")

if __name__ == '__main__':
    main()
