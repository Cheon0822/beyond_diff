import * as fs from 'fs';
import * as path from 'path';

export interface FileEntry {
    name: string;
    relativePath: string;
    isDirectory: boolean;
    size?: number;
    mtime?: number;
    children?: FileEntry[];
}

export interface FilterOptions {
    includeExtensions?: string[];
    excludeExtensions?: string[];
    excludePatterns?: string[];
}

/**
 * Recursively scans a directory and returns a tree structure of FileEntry objects.
 */
export async function scanDirectory(
    dirPath: string, 
    rootPath: string = dirPath, 
    options?: FilterOptions
): Promise<FileEntry[]> {
    const entries: FileEntry[] = [];
    const files = await fs.promises.readdir(dirPath, { withFileTypes: true });

    const includeExts = options?.includeExtensions?.map(ext => ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`);
    const excludeExts = options?.excludeExtensions?.map(ext => ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`);
    const excludePatterns = options?.excludePatterns || [];

    for (const file of files) {
        const fullPath = path.join(dirPath, file.name);
        const relativePath = path.relative(rootPath, fullPath);
        
        // Check generic patterns (file or folder name)
        let isPatternExcluded = false;
        if (excludePatterns.length > 0) {
            isPatternExcluded = excludePatterns.some(pattern => {
                // Simple exact match or contains match for now
                // We could use regex or globs if needed
                return file.name === pattern || file.name.includes(pattern);
            });
        }

        if (isPatternExcluded) {
            continue;
        }

        if (file.isDirectory()) {
            const children = await scanDirectory(fullPath, rootPath, options);
            entries.push({
                name: file.name,
                relativePath,
                isDirectory: true,
                children
            });
        } else {
            const ext = path.extname(file.name).toLowerCase();
            
            // Check filters
            let shouldInclude = true;
            if (includeExts && includeExts.length > 0) {
                shouldInclude = includeExts.includes(ext);
            }
            if (shouldInclude && excludeExts && excludeExts.length > 0) {
                shouldInclude = !excludeExts.includes(ext);
            }

            if (shouldInclude) {
                const stats = await fs.promises.stat(fullPath);
                entries.push({
                    name: file.name,
                    relativePath,
                    isDirectory: false,
                    size: stats.size,
                    mtime: stats.mtimeMs
                });
            }
        }
    }

    return entries.sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) {
            return -1;
        }
        if (!a.isDirectory && b.isDirectory) {
            return 1;
        }
        return a.name.localeCompare(b.name);
    });
}

export interface ComparisonOptions {
    ignoreLineEndings?: boolean;
    ignoreTimestamps?: boolean;
    leftRoot?: string;
    rightRoot?: string;
}

export type DiffStatus = 'same' | 'different' | 'only-left' | 'only-right';

export interface ComparisonResult {
    [relativePath: string]: DiffStatus;
}

/**
 * Compares two file trees and returns a map of relative paths to their status.
 */
export async function compareTrees(
    left: FileEntry[], 
    right: FileEntry[], 
    options: ComparisonOptions = {}
): Promise<ComparisonResult> {
    const result: ComparisonResult = {};
    const leftMap = new Map<string, FileEntry>();
    const rightMap = new Map<string, FileEntry>();

    function buildMap(entries: FileEntry[], map: Map<string, FileEntry>) {
        entries.forEach(entry => {
            map.set(entry.relativePath, entry);
            if (entry.children) {
                buildMap(entry.children, map);
            }
        });
    }

    buildMap(left, leftMap);
    buildMap(right, rightMap);

    const allPaths = new Set([...leftMap.keys(), ...rightMap.keys()]);

    for (const relPath of allPaths) {
        const leftEntry = leftMap.get(relPath);
        const rightEntry = rightMap.get(relPath);

        if (leftEntry && !rightEntry) {
            result[relPath] = 'only-left';
        } else if (!leftEntry && rightEntry) {
            result[relPath] = 'only-right';
        } else if (leftEntry && rightEntry) {
            if (leftEntry.isDirectory !== rightEntry.isDirectory) {
                result[relPath] = 'different';
            } else if (!leftEntry.isDirectory) {
                // Determine if files are same
                let isSame = false;
                
                const sizeMatch = leftEntry.size === rightEntry.size;
                const mtimeMatch = leftEntry.mtime === rightEntry.mtime;

                if (sizeMatch && (options.ignoreTimestamps || mtimeMatch)) {
                    isSame = true;
                } else if (options.ignoreLineEndings || !sizeMatch) {
                    // If line endings are ignored, or size is different but we want to be sure,
                    // we need to compare content.
                    if (options.leftRoot && options.rightRoot) {
                        const leftPath = path.join(options.leftRoot, relPath);
                        const rightPath = path.join(options.rightRoot, relPath);
                        isSame = await compareFileContent(leftPath, rightPath, options.ignoreLineEndings);
                    } else {
                        isSame = sizeMatch && (options.ignoreTimestamps || mtimeMatch);
                    }
                }

                result[relPath] = isSame ? 'same' : 'different';
            } else {
                // Folder exists on both sides
                result[relPath] = 'same';
            }
        }
    }

    // Post-process: Propagate differences up to parent folders
    const paths = Object.keys(result).sort((a, b) => b.length - a.length); // Process deepest first
    paths.forEach(pathStr => {
        const status = result[pathStr];
        if (status !== 'same') {
            const segments = pathStr.split(/[\\/]/);
            if (segments.length > 1) {
                for (let i = 1; i < segments.length; i++) {
                    const parentPath = segments.slice(0, i).join(pathStr.includes('\\') ? '\\' : '/');
                    // If father exists on both sides, mark it as different because of this child
                    if (result[parentPath] === 'same') {
                        result[parentPath] = 'different';
                    }
                }
            }
        }
    });

    return result;
}

/**
 * Helper to compare file content, optionally ignoring line endings.
 */
async function compareFileContent(p1: string, p2: string, ignoreLineEndings?: boolean): Promise<boolean> {
    try {
        const stats1 = await fs.promises.stat(p1);
        const stats2 = await fs.promises.stat(p2);

        // Don't compare very large files by content if not necessary
        // (Limit to 10MB for safety during sync comparison)
        if (stats1.size > 10 * 1024 * 1024 || stats2.size > 10 * 1024 * 1024) {
            return stats1.size === stats2.size;
        }

        const content1 = await fs.promises.readFile(p1);
        const content2 = await fs.promises.readFile(p2);

        if (ignoreLineEndings) {
            const s1 = content1.toString().replace(/\r\n/g, '\n');
            const s2 = content2.toString().replace(/\r\n/g, '\n');
            return s1 === s2;
        }

        return content1.equals(content2);
    } catch (e) {
        return false;
    }
}
