#!/bin/bash
# Baut build/GMeter-unsigned.ipa. Signiert wird erst beim Sideloading.
set -euo pipefail
cd "$(dirname "$0")/.."

xcodebuild -project GMeter.xcodeproj -scheme GMeter -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath build/ipa-dd -quiet \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" build

rm -rf build/ipa build/GMeter-unsigned.ipa
mkdir -p build/ipa/Payload
cp -R build/ipa-dd/Build/Products/Release-iphoneos/GMeter.app build/ipa/Payload/
(cd build/ipa && zip -qry ../GMeter-unsigned.ipa Payload)
echo "Fertig: build/GMeter-unsigned.ipa"
