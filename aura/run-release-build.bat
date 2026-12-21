@echo off
cd /d D:\aura\aura\android
set JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.19.10-hotspot
set PATH=C:\Program Files\nodejs;C:\Program Files\Eclipse Adoptium\jdk-17.0.19.10-hotspot\bin;C:\WINDOWS\system32;C:\WINDOWS
call gradlew.bat --no-daemon assembleRelease -PreactNativeArchitectures=arm64-v8a > D:\aura\aura\gradle-v2-cropfix.log 2>&1
echo EXITCODE=%ERRORLEVEL% >> D:\aura\aura\gradle-v2-cropfix.log
