mkdir -p dist/captures; cap() { screencapture -x dist/captures/$1.png; }
python3 test/sonde-session/serveur.py > req.log 2>&1 &
# Machine jetable de GitHub : mot de passe au hasard pour son propre utilisateur, demandé par Safari.
MDP="essai$RANDOM$RANDOM"; sudo dscl . -passwd "/Users/$(whoami)" "$MDP"
cp -R test/sonde-session/ext /tmp/sonde-ext
for d in com.apple.Safari com.apple.Safari.SandboxBroker; do defaults write $d IncludeDevelopMenu -bool true; defaults write $d ShowDevelopMenu -bool true; done
open -a Safari 'http://localhost:8099/c?pose=1'; sleep 12
open -a Safari 'http://localhost:8099/c?controle'; sleep 3
se() { osascript -e "tell application \"System Events\" to tell process \"Safari\" to $1"; }
osascript -e 'tell application "Safari" to activate'; sleep 1
se 'keystroke "," using command down'; sleep 3
for i in 1 2 3 4 5 6; do se 'click button "Developer" of toolbar 1 of window 1' && break; sleep 2; done; sleep 2
se 'get position of window 1'; se 'get size of window 1'
se 'get {class, name} of every UI element of group 1 of group 1 of window 1'
se 'click button "Add Temporary Extension…" of group 1 of group 1 of window 1' || se 'click at {582, 565}'; sleep 3; se "keystroke \"$MDP\""; sleep 1; se 'key code 36'; sleep 4; cap 1-choix
se 'keystroke "g" using {command down, shift down}'; sleep 2
se 'keystroke "/tmp/sonde-ext"'; sleep 1; cap 2-chemin; se 'key code 36'; sleep 2; cap 3-dossier; se 'key code 36'; sleep 6; cap 4-ajoute
se 'click button "Extensions" of toolbar 1 of window 1'; sleep 3; cap 5-extensions
