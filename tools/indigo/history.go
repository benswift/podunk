// Compare a long-lived Indigo tree with Cinch after every mutation.
package main

import (
	"encoding/json"
	"log"
	"os"

	"github.com/bluesky-social/indigo/atproto/repo/mst"
	"github.com/ipfs/go-cid"
)

func main() {
	var edits [][]string
	if err := json.NewDecoder(os.Stdin).Decode(&edits); err != nil {
		log.Fatal(err)
	}
	tree := mst.NewEmptyTree()
	roots := make([]string, 0, len(edits))
	for i, edit := range edits {
		if len(edit) < 2 {
			log.Fatalf("short edit %d", i)
		}
		key := []byte(edit[1])
		switch edit[0] {
		case "add", "update":
			if len(edit) != 3 {
				log.Fatalf("missing value at edit %d", i)
			}
			value, err := cid.Decode(edit[2])
			if err != nil {
				log.Fatal(err)
			}
			previous, err := tree.Insert(key, value)
			if err != nil || (previous == nil) != (edit[0] == "add") {
				log.Fatalf("unexpected insert result at edit %d: %v", i, err)
			}
		case "delete":
			previous, err := tree.Remove(key)
			if err != nil || previous == nil {
				log.Fatalf("unexpected delete result at edit %d: %v", i, err)
			}
		default:
			log.Fatalf("unknown edit %d", i)
		}
		root, err := tree.RootCID()
		if err != nil {
			log.Fatal(err)
		}
		roots = append(roots, root.String())
	}
	if err := json.NewEncoder(os.Stdout).Encode(roots); err != nil {
		log.Fatal(err)
	}
}
