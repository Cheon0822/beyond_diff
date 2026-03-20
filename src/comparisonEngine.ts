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

    for (const file of files) {
        const fullPath = path.join(dirPath, file.name);
        const relativePath = path.relative(rootPath, fullPath);
        
        if (file.isDirectory()) {
            const children = await scanDirectory(fullPath, rootPath, options);
            // Only include directory if it's not excluded or we want to show all directories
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

export type DiffStatus = 'same' | 'different' | 'only-left' | 'only-right';

export interface ComparisonResult {
    [relativePath: string]: DiffStatus;
}

/**
 * Compares two file trees and returns a map of relative paths to their status.
 */
export function compareTrees(left: FileEntry[], right: FileEntry[]): ComparisonResult {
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

    // Check left entries
    leftMap.forEach((leftEntry, path) => {
        const rightEntry = rightMap.get(path);
        if (!rightEntry) {
            result[path] = 'only-left';
        } else if (leftEntry.isDirectory !== rightEntry.isDirectory) {
            result[path] = 'different';
        } else if (!leftEntry.isDirectory) {
            // Compare file metadata
            if (leftEntry.size !== rightEntry.size || leftEntry.mtime !== rightEntry.mtime) {
                result[path] = 'different';
            } else {
                result[path] = 'same';
            }
        } else {
            // Folder exists on both sides
            result[path] = 'same';
        }
    });

    // Check right entries for 'only-right'
    rightMap.forEach((rightEntry, path) => {
        if (!leftMap.has(path)) {
            result[path] = 'only-right';
        }
    });

    // Post-process: Propagate differences up to parent folders
    const paths = Object.keys(result).sort((a, b) => b.length - a.length); // Process deepest first
    paths.forEach(path => {
        const status = result[path];
        if (status !== 'same') {
            const segments = path.split(/[\\/]/);
            if (segments.length > 1) {
                for (let i = 1; i < segments.length; i++) {
                    const parentPath = segments.slice(0, i).join(path.includes('\\') ? '\\' : '/');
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
