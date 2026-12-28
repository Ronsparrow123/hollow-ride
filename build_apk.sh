#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/home/antigravity/hollow-ride"
ANDROID_DIR="$PROJECT_DIR/android"
BUILD_DIR="$PROJECT_DIR/build"
SDK_DIR="/opt/android-sdk"
BT="$SDK_DIR/build-tools/35.0.0"
PLATFORM="$SDK_DIR/platforms/android-35/android.jar"
KEYSTORE="$PROJECT_DIR/hollowride.jks"
OUT_APK="$PROJECT_DIR/HollowRide.apk"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/compiled_res" "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex"

echo "[1/6] Compiling resources with aapt2..."
"$BT/aapt2" compile --dir "$ANDROID_DIR/res" -o "$BUILD_DIR/compiled_res.zip"

echo "[2/6] Linking manifest, resources, and game assets..."
"$BT/aapt2" link \
  -o "$BUILD_DIR/unsigned.apk" \
  -I "$PLATFORM" \
  --manifest "$ANDROID_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  -A "$ANDROID_DIR/assets" \
  "$BUILD_DIR/compiled_res.zip" \
  --auto-add-overlay

echo "[3/6] Compiling Java sources..."
javac --release 11 \
  -classpath "$PLATFORM" \
  -d "$BUILD_DIR/classes" \
  "$BUILD_DIR/gen/com/hollowride/game/R.java" \
  "$ANDROID_DIR/src/com/hollowride/game/MainActivity.java"

echo "[4/6] Converting bytecode to DEX with d8..."
"$BT/d8" --min-api 24 --lib "$PLATFORM" --output "$BUILD_DIR/dex" $(find "$BUILD_DIR/classes" -name "*.class")

cp "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/with_dex.apk"
(cd "$BUILD_DIR/dex" && zip -u "$BUILD_DIR/with_dex.apk" classes.dex)

echo "[5/6] Aligning APK with zipalign..."
"$BT/zipalign" -f -p 4 "$BUILD_DIR/with_dex.apk" "$BUILD_DIR/aligned.apk"

if [ ! -f "$KEYSTORE" ]; then
  echo "Generating persistent signing keystore..."
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -alias hollowride \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass hollowride2026 \
    -keypass hollowride2026 \
    -dname "CN=Hollow Ride, OU=Game, O=Hollow Ride Studio, L=Bengaluru, S=KA, C=IN"
fi

echo "[6/6] Signing APK (v1 + v2 + v3)..."
"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias hollowride \
  --ks-pass pass:hollowride2026 \
  --key-pass pass:hollowride2026 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

echo "Verifying APK..."
"$BT/apksigner" verify --verbose "$OUT_APK" | head -n 20
ls -lh "$OUT_APK"
echo "SUCCESS: Built $OUT_APK"
