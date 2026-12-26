package main

import (
	"errors"
	"fmt"
	"slices"
)

// Dossier : un bouton qui déplie un petit groupe d'autres boutons dans la grille du pavé.
// Il les désigne par leur identifiant ; un bouton rangé dans un dossier n'est plus posé
// sur le pavé, l'interface ne le montre que sous son dossier déplié. Un dossier ne contient ni
// dossier ni titre de zone : il n'a qu'un niveau.

const maxFolderItems = 16

func normalizeFolderItems(items []int) ([]int, error) {
	if len(items) == 0 {
		return nil, errors.New("un dossier contient au moins un bouton")
	}
	if len(items) > maxFolderItems {
		return nil, fmt.Errorf("%d boutons au plus dans un dossier", maxFolderItems)
	}
	seen := map[int]bool{}
	for _, id := range items {
		if id <= 0 || seen[id] {
			return nil, fmt.Errorf("bouton de dossier invalide : %d", id)
		}
		seen[id] = true
	}
	return slices.Clone(items), nil
}

// folderOf rend le dossier où un bouton est rangé, s'il l'est.
func (c Config) folderOf(id int) (Macro, bool) {
	for _, macro := range c.Macros {
		if macro.Kind == macroKindFolder && macro.ID != id && slices.Contains(macro.Items, id) {
			return macro, true
		}
	}
	return Macro{}, false
}

// checkFolder vérifie ce qu'un dossier contient : des boutons qui existent, autres que
// lui, et ni dossier ni titre. Dans l'autre sens, un bouton déjà rangé dans un dossier ne
// peut pas devenir lui-même un dossier ou un titre.
func (c Config) checkFolder(macro Macro) error {
	nests := macro.Kind == macroKindFolder || macro.Kind == macroKindLabel
	if folder, inside := c.folderOf(macro.ID); macro.ID != 0 && nests && inside {
		return fmt.Errorf("ce bouton est rangé dans le dossier « %s » : sors-le d'abord", folder.Label)
	}
	if macro.Kind != macroKindFolder {
		return nil
	}
	for _, id := range macro.Items {
		position := c.macroPosition(id)
		switch {
		case position < 0 || id == macro.ID:
			return fmt.Errorf("bouton de dossier inconnu : %d", id)
		case c.Macros[position].Kind == macroKindFolder || c.Macros[position].Kind == macroKindLabel:
			return errors.New("un dossier ne contient ni dossier ni titre de zone")
		}
	}
	return nil
}

// dropFromFolders retire un bouton supprimé des dossiers qui le contenaient. Un dossier
// peut ainsi se retrouver vide : il reste en place, à remplir de nouveau ou à supprimer.
func (c *Config) dropFromFolders(id int) {
	for i := range c.Macros {
		if c.Macros[i].Kind == macroKindFolder && slices.Contains(c.Macros[i].Items, id) {
			c.Macros[i].Items = slices.DeleteFunc(slices.Clone(c.Macros[i].Items), func(item int) bool { return item == id })
		}
	}
}
