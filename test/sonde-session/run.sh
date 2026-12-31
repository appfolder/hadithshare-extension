# Safari ordinaire (sans pilotage) : un onglet ouvert par une extension retrouve-t-il la session ?
mkdir -p dist/captures; cap() { screencapture -x dist/captures/$1.png; }
python3 test/sonde-session/serveur.py > req.log 2>&1 &
for d in com.apple.Safari com.apple.Safari.SandboxBroker; do defaults write $d IncludeDevelopMenu -bool true; defaults write $d ShowDevelopMenu -bool true; defaults write $d DeveloperMenuVisibility -bool true; done
open -a Safari 'http://localhost:8099/c?pose=1'; sleep 8
open -a Safari 'http://localhost:8099/c?controle'; sleep 4; cat req.log; cap 1-depart
osascript -e 'tell application "System Events" to tell process "Safari" to get name of every menu bar item of menu bar 1'
osascript -e 'tell application "Safari" to activate' -e 'delay 1' -e 'tell application "System Events" to keystroke "," using command down' ; sleep 4; cap 2-reglages
osascript -e 'tell application "System Events" to tell process "Safari" to get {name, title} of every window'
osascript -e 'tell application "System Events" to tell process "Safari" to get {name, description} of every button of toolbar 1 of window 1'
for t in Developer Advanced; do osascript -e "tell application \"System Events\" to tell process \"Safari\" to click button \"$t\" of toolbar 1 of window 1"; sleep 3; cap "3-$t"
osascript -e 'tell application "System Events" to tell process "Safari" to get {role, name, description} of entire contents of window 1' | tr ',' '\n' | grep -v "missing value\|^ *$" | sort | uniq -c | head -80; done
osascript -e 'tell application "System Events" to tell process "Safari" to get name of every menu item of menu 1 of menu bar item "Develop" of menu bar 1'
