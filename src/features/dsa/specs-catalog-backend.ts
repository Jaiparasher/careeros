import type { InternalDSAProblemSpec } from './specs-types'

/**
 * Additional core algorithmic design problems and dedicated Java Backend
 * practical coding exercises (9 original specifications; 24 total with Part 1).
 */
export const CORE_AND_BACKEND_DSA_SPECS_PART_2: readonly InternalDSAProblemSpec[] = [
  {
    slug: 'number-of-islands',
    title: 'Number of Islands',
    difficulty: 'medium',
    patterns: ['Graph', 'BFS', 'DFS', 'Matrix'],
    collection: 'core-dsa',
    estimatedMinutes: 25,
    isSystem: true,
    statementMd:
      'Given an `m x n` character matrix `grid` where `1` denotes land and `0` denotes water, count how many separate islands exist. Land cells belong to the same island when connected horizontally or vertically.',
    constraints: [
      '1 <= m, n <= 300',
      'grid[r][c] is either "0" or "1".',
    ],
    examples: [
      { input: '11000\n11000\n00100\n00011', output: '3' },
      { input: '11110\n11010\n11000\n00000', output: '1' },
    ],
    hints: [
      { level: 1, title: 'Connected components on a grid', body: 'Each unvisited "1" initiates a flood-fill covering its entire island.' },
      { level: 2, title: 'Sink visited land cells', body: 'When discovering a "1", increment count and mark all 4-directionally reachable "1" cells as "0" via BFS/DFS.' },
      { level: 3, title: 'Mark before enqueuing in BFS', body: 'Set grid[nr][nc] = "0" when pushing onto the BFS queue to prevent duplicate visits.' },
    ],
    editorial: {
      approachTitle: '4-Directional Flood Fill (DFS / BFS)',
      summary: 'Scan rows and columns; each time an unvisited land cell is encountered, increment count and flood-fill its component.',
      walkthroughSteps: [
        'Loop `r = 0..rows-1`, `c = 0..cols-1`.',
        'Whenever `grid[r][c] == \'1\'`, increment `islands` and flood-fill all connected land cells to `\'0\'`.',
        'Return `islands`.',
      ],
      timeComplexity: 'O(m * n)',
      spaceComplexity: 'O(m * n) worst-case recursion/queue',
      commonMistakes: ['Diagonal neighbors are NOT connected.', 'Enqueuing neighbors before marking visited causes queue blow-up.'],
    },
    optimalTimeComplexity: 'O(m * n)',
    optimalSpaceComplexity: 'O(min(m, n)) with BFS',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public int numIslands(char[][] grid) {
        // Write your solution here
        return 0;
    }
}`,
      'C++': `#include <vector>
using namespace std;

class Solution {
public:
    int numIslands(vector<vector<char>>& grid) {
        // Write your solution here
        return 0;
    }
};`,
      Python: `class Solution:
    def numIslands(self, grid: list[list[str]]) -> int:
        # Write your solution here
        return 0`,
      JavaScript: `function numIslands(grid) {
  // Write your solution here
  return 0;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        List<char[]> rows = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (!line.isEmpty()) rows.add(line.toCharArray());
        }
        System.out.println(new Solution().numIslands(rows.toArray(new char[0][])));
    }
}`,
      'C++': `
#include <iostream>
#include <string>
#include <vector>
int main() {
    std::vector<std::vector<char>> grid;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        grid.emplace_back(line.begin(), line.end());
    }
    std::cout << Solution().numIslands(grid) << "\\n";
    return 0;
}`,
      Python: `
import sys
grid = [list(ln.strip()) for ln in sys.stdin.read().splitlines() if ln.strip()]
print(Solution().numIslands(grid))`,
      JavaScript: `
const fs = require('fs');
const grid = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean).map((r) => r.trim().split(''));
console.log(numIslands(grid));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '11000\n11000\n00100\n00011', expectedOutput: '3' },
      { orderIndex: 1, inputText: '11110\n11010\n11000\n00000', expectedOutput: '1' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '000\n000', expectedOutput: '0' },
      { orderIndex: 1, inputText: '101\n010\n101', expectedOutput: '5' },
    ],
  },
  {
    slug: 'trapping-rain-water',
    title: 'Trapping Rain Water',
    difficulty: 'hard',
    patterns: ['Two Pointers', 'Stack', 'Array'],
    collection: 'core-dsa',
    estimatedMinutes: 35,
    isSystem: true,
    statementMd:
      'Given `n` non-negative integers `height` representing unit-width elevation bars, compute total units of water trapped between the bars after rainfall.',
    constraints: [
      '1 <= height.length <= 2 * 10^4',
      '0 <= height[i] <= 10^5',
    ],
    examples: [
      { input: 'height = [0,1,0,2,1,0,1,3,2,1,2,1]', output: '6' },
      { input: 'height = [4,2,0,3,2,5]', output: '9' },
    ],
    hints: [
      { level: 1, title: 'Water above column i', body: 'Column `i` traps `max(0, min(maxLeft[i], maxRight[i]) - height[i])` units.' },
      { level: 2, title: 'Eliminate prefix/suffix arrays', body: 'Use two pointers `left` and `right` tracking `leftMax` and `rightMax`.' },
      { level: 3, title: 'Compare current heights', body: 'When `height[left] <= height[right]`, `leftMax` guarantees the limiting wall on the left side regardless of interior taller bars on the right.' },
    ],
    editorial: {
      approachTitle: 'O(1)-Space Two-Pointer Boundary Tracking',
      summary: 'Process whichever pointer has the smaller height so `min(maxLeft, maxRight)` is known deterministically.',
      walkthroughSteps: [
        'Initialize `l = 0`, `r = n - 1`, `lMax = 0`, `rMax = 0`, `water = 0`.',
        'While `l < r`: if `h[l] <= h[r]`, update `lMax = max(lMax, h[l])`, add `lMax - h[l]`, `l++`.',
        'Else update `rMax = max(rMax, h[r])`, add `rMax - h[r]`, `r--`.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(1)',
      commonMistakes: ['Subtracting before updating `lMax`/`rMax`, yielding negative water amounts.'],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public int trap(int[] height) {
        // Write your solution here
        return 0;
    }
}`,
      'C++': `#include <vector>
#include <algorithm>
using namespace std;

class Solution {
public:
    int trap(vector<int>& height) {
        // Write your solution here
        return 0;
    }
};`,
      Python: `class Solution:
    def trap(self, height: list[int]) -> int:
        # Write your solution here
        return 0`,
      JavaScript: `function trap(height) {
  // Write your solution here
  return 0;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int[] h = new int[parts.length];
        for (int i = 0; i < parts.length; i++) h[i] = Integer.parseInt(parts[i]);
        System.out.println(new Solution().trap(h));
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream iss(line);
    std::vector<int> h;
    int x;
    while (iss >> x) h.push_back(x);
    std::cout << Solution().trap(h) << "\\n";
    return 0;
}`,
      Python: `
import sys
h = [int(x) for x in sys.stdin.read().split()]
print(Solution().trap(h))`,
      JavaScript: `
const fs = require('fs');
const h = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
console.log(trap(h));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '0 1 0 2 1 0 1 3 2 1 2 1', expectedOutput: '6' },
      { orderIndex: 1, inputText: '4 2 0 3 2 5', expectedOutput: '9' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '1 2 3 4', expectedOutput: '0' },
      { orderIndex: 1, inputText: '5 0 5', expectedOutput: '5' },
    ],
  },
  {
    slug: 'kth-largest-element-in-an-array',
    title: 'Kth Largest Element in an Array',
    difficulty: 'medium',
    patterns: ['Heap / Priority Queue', 'Divide and Conquer'],
    collection: 'core-dsa',
    estimatedMinutes: 20,
    isSystem: true,
    statementMd:
      'Given an unsorted integer array `nums` and integer `k`, return the `k`-th largest element in sorted descending order (counting duplicates, not distinct rank).',
    constraints: [
      '1 <= k <= nums.length <= 10^5',
      '-10^4 <= nums[i] <= 10^4',
    ],
    examples: [
      { input: 'nums = [3,2,1,5,6,4], k = 2', output: '5' },
      { input: 'nums = [3,2,3,1,2,4,5,5,6], k = 4', output: '4' },
    ],
    hints: [
      { level: 1, title: 'Avoid full sort if k is small', body: 'You do not need every rank outside the top k.' },
      { level: 2, title: 'Keep a min-heap of capacity k', body: 'Push values into a min-heap; whenever size exceeds `k`, pop the smallest item.' },
      { level: 3, title: 'Top of k-sized min-heap is the kth largest', body: 'After scanning all elements, `pq.peek()` equals the kth largest value in `O(n log k)`.' },
    ],
    editorial: {
      approachTitle: 'Fixed-Capacity Min-Heap',
      summary: 'Retain only the largest `k` elements seen so far inside a min-heap of size `<= k`.',
      walkthroughSteps: [
        'Initialize min-heap `pq`.',
        'Insert each `num` into `pq`; if `pq.size() > k`, `pq.poll()`.',
        'Return `pq.peek()`.',
      ],
      timeComplexity: 'O(n log k)',
      spaceComplexity: 'O(k)',
      commonMistakes: ['Deduping values with a Set when problem explicitly counts duplicates.'],
    },
    optimalTimeComplexity: 'O(n log k)',
    optimalSpaceComplexity: 'O(k)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int findKthLargest(int[] nums, int k) {
        // Write your solution here
        return 0;
    }
}`,
      'C++': `#include <vector>
#include <queue>
using namespace std;

class Solution {
public:
    int findKthLargest(vector<int>& nums, int k) {
        // Write your solution here
        return 0;
    }
};`,
      Python: `import heapq

class Solution:
    def findKthLargest(self, nums: list[int], k: int) -> int:
        # Write your solution here
        return 0`,
      JavaScript: `function findKthLargest(nums, k) {
  // Write your solution here
  return 0;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int k = Integer.parseInt(br.readLine().trim());
        int[] nums = new int[parts.length];
        for (int i = 0; i < parts.length; i++) nums[i] = Integer.parseInt(parts[i]);
        System.out.println(new Solution().findKthLargest(nums, k));
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line1, line2;
    std::getline(std::cin, line1);
    std::getline(std::cin, line2);
    std::istringstream iss(line1);
    std::vector<int> nums;
    int x;
    while (iss >> x) nums.push_back(x);
    std::cout << Solution().findKthLargest(nums, std::stoi(line2)) << "\\n";
    return 0;
}`,
      Python: `
import sys
lines = sys.stdin.read().strip().splitlines()
nums = [int(x) for x in lines[0].split()]
k = int(lines[1].strip())
print(Solution().findKthLargest(nums, k))`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/);
const nums = lines[0].trim().split(/\\s+/).map(Number);
console.log(findKthLargest(nums, Number(lines[1].trim())));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '3 2 1 5 6 4\n2', expectedOutput: '5' },
      { orderIndex: 1, inputText: '3 2 3 1 2 4 5 5 6\n4', expectedOutput: '4' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '-1 -2 -3\n2', expectedOutput: '-2' },
      { orderIndex: 1, inputText: '7\n1', expectedOutput: '7' },
    ],
  },
  {
    slug: 'lru-cache',
    title: 'LRU Cache',
    difficulty: 'medium',
    patterns: ['Design', 'Hash Table', 'Doubly Linked List'],
    collection: 'core-dsa',
    estimatedMinutes: 35,
    isSystem: true,
    statementMd:
      'Design a Least Recently Used (LRU) cache supporting `get(key)` and `put(key, value)` in `O(1)` average time. When inserting a new key at full `capacity`, evict the entry that has gone longest without being read or updated. Return `-1` on `get` misses.',
    constraints: [
      '1 <= capacity <= 3000',
      '0 <= key, value <= 10^5',
      'Driver executes scripted commands: CAP c, GET k, PUT k v.',
    ],
    examples: [
      { input: 'CAP 2 -> PUT 1 1 -> PUT 2 2 -> GET 1 -> PUT 3 3 -> GET 2 -> GET 3', output: '[1,-1,3]' },
    ],
    hints: [
      { level: 1, title: 'Combine two O(1) data structures', body: 'A HashMap locates keys in O(1), while a doubly linked list maintains recency order in O(1).' },
      { level: 2, title: 'Sentinel head/tail nodes', body: 'Dummy `head` and `tail` nodes eliminate null-pointer edge cases when removing and re-inserting nodes.' },
      { level: 3, title: 'Both GET and PUT update recency', body: 'Updating an existing key via `put` must also promote its node to most-recently-used without triggering eviction.' },
    ],
    editorial: {
      approachTitle: 'HashMap + Doubly Linked List (or Java LinkedHashMap reference)',
      summary: 'Map integer keys to list nodes and maintain MRU-to-LRU node ordering with sentinel boundaries for O(1) splice/evict.',
      walkthroughSteps: [
        'Store `Map<Integer, Node>` plus sentinel `head <-> tail` list.',
        'On `get(k)`: return `-1` if absent, otherwise detach node and move right after `head`.',
        'On `put(k, v)`: update & move to front if present; else insert at front and evict `tail.prev` if size exceeds `capacity`.',
      ],
      timeComplexity: 'O(1) per get/put',
      spaceComplexity: 'O(capacity)',
      commonMistakes: ['Forgetting to remove `evicted.key` from the HashMap.', 'Evicting when overwriting an already-existing key.'],
    },
    optimalTimeComplexity: 'O(1)',
    optimalSpaceComplexity: 'O(capacity)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class LRUCache {
    public LRUCache(int capacity) {
        // Initialize data structures
    }

    public int get(int key) {
        return -1;
    }

    public void put(int key, int value) {
        // Insert or update key
    }
}`,
      'C++': `#include <unordered_map>
#include <list>
using namespace std;

class LRUCache {
public:
    LRUCache(int capacity) {
        // Initialize data structures
    }

    int get(int key) {
        return -1;
    }

    void put(int key, int value) {
        // Insert or update key
    }
};`,
      Python: `class LRUCache:
    def __init__(self, capacity: int):
        pass

    def get(self, key: int) -> int:
        return -1

    def put(self, key: int, value: int) -> None:
        pass`,
      JavaScript: `class LRUCache {
  constructor(capacity) {}

  get(key) {
    return -1;
  }

  put(key, value) {}
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int cap = Integer.parseInt(br.readLine().trim());
        LRUCache cache = new LRUCache(cap);
        List<Integer> out = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            if (p[0].equals("PUT")) cache.put(Integer.parseInt(p[1]), Integer.parseInt(p[2]));
            else if (p[0].equals("GET")) out.add(cache.get(Integer.parseInt(p[1])));
        }
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < out.size(); i++) {
            if (i > 0) sb.append(",");
            sb.append(out.get(i));
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <string>
#include <vector>
int main() {
    int cap;
    std::cin >> cap;
    LRUCache cache(cap);
    std::vector<int> out;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "PUT") {
            int k, v;
            std::cin >> k >> v;
            cache.put(k, v);
        } else if (cmd == "GET") {
            int k;
            std::cin >> k;
            out.push_back(cache.get(k));
        }
    }
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << out[i];
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
lines = [ln.strip() for ln in sys.stdin.read().splitlines() if ln.strip()]
cache = LRUCache(int(lines[0]))
out = []
for ln in lines[1:]:
    parts = ln.split()
    if parts[0] == "PUT":
        cache.put(int(parts[1]), int(parts[2]))
    elif parts[0] == "GET":
        out.append(cache.get(int(parts[1])))
print("[" + ",".join(str(x) for x in out) + "]")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
const cache = new LRUCache(Number(lines[0]));
const out = [];
for (const ln of lines.slice(1)) {
  const p = ln.trim().split(/\\s+/);
  if (p[0] === 'PUT') cache.put(Number(p[1]), Number(p[2]));
  else if (p[0] === 'GET') out.push(cache.get(Number(p[1])));
}
console.log('[' + out.join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '2\nPUT 1 1\nPUT 2 2\nGET 1\nPUT 3 3\nGET 2\nPUT 4 4\nGET 1\nGET 3\nGET 4', expectedOutput: '[1,-1,-1,3,4]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '1\nPUT 2 1\nGET 2\nPUT 3 2\nGET 2\nGET 3', expectedOutput: '[1,-1,2]' },
      { orderIndex: 1, inputText: '2\nPUT 1 10\nPUT 2 20\nPUT 1 15\nPUT 3 30\nGET 2\nGET 1', expectedOutput: '[-1,15]' },
    ],
  },
  {
    slug: 'implement-trie-prefix-tree',
    title: 'Implement Trie (Prefix Tree)',
    difficulty: 'medium',
    patterns: ['Trie', 'Design', 'String'],
    collection: 'core-dsa',
    estimatedMinutes: 25,
    isSystem: true,
    statementMd:
      'Implement a Trie supporting `insert(word)`, `search(word)` (exact match), and `startsWith(prefix)` (prefix match) over lowercase English words `a..z`.',
    constraints: [
      '1 <= word.length, prefix.length <= 2000',
      'Lowercase letters a-z only.',
    ],
    examples: [
      { input: 'INS apple -> SRCH apple -> SRCH app -> PRE app -> INS app -> SRCH app', output: '[true,false,true,true]' },
    ],
    hints: [
      { level: 1, title: '26-slot array or character map per node', body: 'Each node stores child pointers for characters `a..z` and an `isEnd` boolean flag.' },
      { level: 2, title: 'Distinguish word end from prefix', body: '`search` requires walking all chars AND verifying `node.isEnd == true`; `startsWith` only checks reachability.' },
      { level: 3, title: 'Keep node allocation minimal', body: 'Using `TrieNode[26]` keeps lookup strictly `O(word.length)` with zero hashing overhead.' },
    ],
    editorial: {
      approachTitle: '26-Way Character Prefix Tree',
      summary: 'Walk one node per letter using `ch - \'a\'` indexing and mark terminal nodes with `isEnd`.',
      walkthroughSteps: [
        'Start `curr = root` on every operation.',
        'For `insert`, create child node on missing transitions and mark `curr.isEnd = true`.',
        'Factor shared `walk(str)` helper returning node or `null`.',
      ],
      timeComplexity: 'O(L) per operation',
      spaceComplexity: 'O(total inserted characters)',
      commonMistakes: ['Returning `true` from `search("app")` when `"apple"` was inserted without `isEnd` on the second `p`.'],
    },
    optimalTimeComplexity: 'O(L)',
    optimalSpaceComplexity: 'O(N * L)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Trie {
    public Trie() {
        // Initialize root
    }

    public void insert(String word) {}

    public boolean search(String word) {
        return false;
    }

    public boolean startsWith(String prefix) {
        return false;
    }
}`,
      'C++': `#include <string>
using namespace std;

class Trie {
public:
    Trie() {}

    void insert(string word) {}

    bool search(string word) {
        return false;
    }

    bool startsWith(string prefix) {
        return false;
    }
};`,
      Python: `class Trie:
    def __init__(self):
        pass

    def insert(self, word: str) -> None:
        pass

    def search(self, word: str) -> bool:
        return False

    def startsWith(self, prefix: str) -> bool:
        return False`,
      JavaScript: `class Trie {
  constructor() {}

  insert(word) {}

  search(word) {
    return false;
  }

  startsWith(prefix) {
    return false;
  }
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        Trie trie = new Trie();
        List<String> out = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            if (p[0].equals("INS")) trie.insert(p[1]);
            else if (p[0].equals("SRCH")) out.add(trie.search(p[1]) ? "true" : "false");
            else if (p[0].equals("PRE")) out.add(trie.startsWith(p[1]) ? "true" : "false");
        }
        System.out.println("[" + String.join(",", out) + "]");
    }
}`,
      'C++': `
#include <iostream>
#include <string>
#include <vector>
int main() {
    Trie trie;
    std::vector<std::string> out;
    std::string cmd, arg;
    while (std::cin >> cmd >> arg) {
        if (cmd == "INS") trie.insert(arg);
        else if (cmd == "SRCH") out.push_back(trie.search(arg) ? "true" : "false");
        else if (cmd == "PRE") out.push_back(trie.startsWith(arg) ? "true" : "false");
    }
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << out[i];
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
trie = Trie()
out = []
for ln in sys.stdin.read().splitlines():
    if not ln.strip(): continue
    cmd, arg = ln.split()
    if cmd == "INS": trie.insert(arg)
    elif cmd == "SRCH": out.append("true" if trie.search(arg) else "false")
    elif cmd == "PRE": out.append("true" if trie.startsWith(arg) else "false")
print("[" + ",".join(out) + "]")`,
      JavaScript: `
const fs = require('fs');
const trie = new Trie();
const out = [];
for (const ln of fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean)) {
  const [cmd, arg] = ln.trim().split(/\\s+/);
  if (cmd === 'INS') trie.insert(arg);
  else if (cmd === 'SRCH') out.push(trie.search(arg) ? 'true' : 'false');
  else if (cmd === 'PRE') out.push(trie.startsWith(arg) ? 'true' : 'false');
}
console.log('[' + out.join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: 'INS apple\nSRCH apple\nSRCH app\nPRE app\nINS app\nSRCH app', expectedOutput: '[true,false,true,true]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: 'SRCH a\nPRE a\nINS backend\nPRE back\nSRCH back\nINS back\nSRCH back', expectedOutput: '[false,false,true,false,true]' },
    ],
  },
  // ─── Dedicated Java Backend Engineering Problems ─────────────────────────
  {
    slug: 'rate-limiter-sliding-window',
    title: 'Sliding Window API Rate Limiter',
    difficulty: 'medium',
    patterns: ['Design', 'Queue', 'Hash Table', 'Java Backend'],
    collection: 'java-backend',
    estimatedMinutes: 25,
    isSystem: true,
    statementMd:
      'Implement a per-client sliding-window API rate limiter supporting `allowRequest(clientId, timestampMs)` where a client is allowed at most `maxRequests` within `(timestampMs - windowMs, timestampMs]` inclusive-right, exclusive-left. Evict expired timestamps deterministically and record only allowed requests.',
    constraints: [
      '1 <= maxRequests <= 10^4',
      '1 <= windowMs <= 10^7',
      'Timestamps arrive in non-decreasing order.',
    ],
    examples: [
      { input: 'maxRequests = 2, windowMs = 1000: (u1@100)->true, (u1@400)->true, (u1@900)->false, (u1@1100)->true', output: '[true,true,false,true]' },
    ],
    hints: [
      { level: 1, title: 'Store timestamps per client', body: 'Map `clientId -> Deque<Long>` keeping allowed request timestamps in ascending order.' },
      { level: 2, title: 'Evict stale entries from queue head', body: 'Before evaluating capacity, poll while `!deque.isEmpty() && deque.peekFirst() <= timestampMs - windowMs`.' },
      { level: 3, title: 'Only append accepted timestamps', body: 'If `deque.size() < maxRequests`, append `timestampMs` and return `true`; rejected calls must NOT consume quota.' },
    ],
    editorial: {
      approachTitle: 'HashMap + Monotonic Deque per Client',
      summary: 'Each timestamp enters and leaves a client deque at most once, guaranteeing amortized `O(1)` admission checks.',
      walkthroughSteps: [
        'Retrieve or allocate `ArrayDeque<Long>` for `clientId`.',
        'Remove head timestamps `<= timestampMs - windowMs`.',
        'If size `< maxRequests`, append `timestampMs` and return `true`; else return `false`.',
      ],
      timeComplexity: 'O(1) amortized per request',
      spaceComplexity: 'O(U * maxRequests)',
      commonMistakes: ['Recording rejected requests in the deque, extending lockout indefinitely.', 'Using inclusive lower bound `>=` instead of `<= timestampMs - windowMs` boundary pruning.'],
    },
    optimalTimeComplexity: 'O(1) amortized',
    optimalSpaceComplexity: 'O(active requests)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class RateLimiter {
    public RateLimiter(int maxRequests, long windowMs) {
        // Initialize state
    }

    public boolean allowRequest(String clientId, long timestampMs) {
        // Implement sliding window check
        return false;
    }
}`,
      'C++': `#include <string>
#include <unordered_map>
#include <deque>
using namespace std;

class RateLimiter {
public:
    RateLimiter(int maxRequests, long long windowMs) {}

    bool allowRequest(const string& clientId, long long timestampMs) {
        return false;
    }
};`,
      Python: `from collections import defaultdict, deque

class RateLimiter:
    def __init__(self, maxRequests: int, windowMs: int):
        pass

    def allowRequest(self, clientId: str, timestampMs: int) -> bool:
        return False`,
      JavaScript: `class RateLimiter {
  constructor(maxRequests, windowMs) {}

  allowRequest(clientId, timestampMs) {
    return false;
  }
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] cfg = br.readLine().trim().split("\\\\s+");
        RateLimiter rl = new RateLimiter(Integer.parseInt(cfg[0]), Long.parseLong(cfg[1]));
        List<String> out = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            out.add(rl.allowRequest(p[0], Long.parseLong(p[1])) ? "true" : "false");
        }
        System.out.println("[" + String.join(",", out) + "]");
    }
}`,
      'C++': `
#include <iostream>
#include <string>
#include <vector>
int main() {
    int m;
    long long w;
    std::cin >> m >> w;
    RateLimiter rl(m, w);
    std::vector<std::string> out;
    std::string cid;
    long long ts;
    while (std::cin >> cid >> ts) {
        out.push_back(rl.allowRequest(cid, ts) ? "true" : "false");
    }
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << out[i];
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
lines = [ln.strip() for ln in sys.stdin.read().splitlines() if ln.strip()]
m, w = map(int, lines[0].split())
rl = RateLimiter(m, w)
out = []
for ln in lines[1:]:
    cid, ts = ln.split()
    out.append("true" if rl.allowRequest(cid, int(ts)) else "false")
print("[" + ",".join(out) + "]")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
const [m, w] = lines[0].trim().split(/\\s+/).map(Number);
const rl = new RateLimiter(m, w);
const out = lines.slice(1).map((l) => {
  const [cid, ts] = l.trim().split(/\\s+/);
  return rl.allowRequest(cid, Number(ts)) ? 'true' : 'false';
});
console.log('[' + out.join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '2 1000\nu1 100\nu1 400\nu1 900\nu1 1100', expectedOutput: '[true,true,false,true]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '2 500\na 10\nb 10\na 20\na 30\nb 40\na 510', expectedOutput: '[true,true,true,false,true,true]' },
    ],
  },
  {
    slug: 'consistent-hashing-ring',
    title: 'Consistent Hashing Ring Partition Lookup',
    difficulty: 'medium',
    patterns: ['Design', 'Binary Search', 'TreeMap', 'Java Backend'],
    collection: 'java-backend',
    estimatedMinutes: 30,
    isSystem: true,
    statementMd:
      'Implement a deterministic consistent hashing ring over position space `[0, ringSize - 1]`. Commands `ADD nodePos nodeId`, `REMOVE nodePos`, and `ROUTE keyPos` route any `keyPos` clockwise to the smallest node position `>= keyPos` (wrapping to the smallest node position on the ring if none exist, or `"NONE"` when empty). Duplicate `ADD` at distinct positions inserts directly.',
    constraints: [
      '0 <= nodePos, keyPos < 10^9',
      'At most 10^4 operations.',
    ],
    examples: [
      { input: 'ADD 10 nodeA -> ADD 50 nodeB -> ROUTE 25 -> ROUTE 60 -> REMOVE 10 -> ROUTE 60', output: '["nodeB","nodeA","nodeB"]' },
    ],
    hints: [
      { level: 1, title: 'Ordered successor lookup', body: 'You need fast insertion, deletion, and clockwise ceiling queries (`ceilingEntry` in Java `TreeMap`).' },
      { level: 2, title: 'Wrap around the ring', body: 'When `ceilingEntry(keyPos)` is null, wrap clockwise back to `firstEntry()`.' },
      { level: 3, title: 'Why interviews ask this', body: 'Maps directly to how distributed caches (Redis Cluster / Cassandra / Kafka partition rings) minimize key movement when scaling nodes.' },
    ],
    editorial: {
      approachTitle: 'Ordered Map (`TreeMap` / Balanced BST) Clockwise Ring',
      summary: 'Maintain active node positions in an ordered map so `ADD`, `REMOVE`, and clockwise wrap-around routing run in `O(log N)`.',
      walkthroughSteps: [
        'Use `TreeMap<Integer, String>` (Java), `std::map<int, string>` (C++), or `bisect` / sorted list (Python/JS).',
        'On `ROUTE pos`: query `ceilingEntry(pos)`; if null, query `firstEntry()`.',
        'Return `"NONE"` if empty, otherwise return the matched `nodeId`.',
      ],
      timeComplexity: 'O(log N) per operation',
      spaceComplexity: 'O(N)',
      commonMistakes: ['Forgetting wrap-around to `firstEntry()` when `keyPos > max(nodePos)`.'],
    },
    optimalTimeComplexity: 'O(log N)',
    optimalSpaceComplexity: 'O(N)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class HashRing {
    public void addNode(int position, String nodeId) {}

    public void removeNode(int position) {}

    public String route(int keyPos) {
        return "NONE";
    }
}`,
      'C++': `#include <map>
#include <string>
using namespace std;

class HashRing {
public:
    void addNode(int position, const string& nodeId) {}

    void removeNode(int position) {}

    string route(int keyPos) {
        return "NONE";
    }
};`,
      Python: `class HashRing:
    def addNode(self, position: int, nodeId: str) -> None:
        pass

    def removeNode(self, position: int) -> None:
        pass

    def route(self, keyPos: int) -> str:
        return "NONE"`,
      JavaScript: `class HashRing {
  addNode(position, nodeId) {}

  removeNode(position) {}

  route(keyPos) {
    return 'NONE';
  }
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        HashRing ring = new HashRing();
        List<String> out = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            if (p[0].equals("ADD")) ring.addNode(Integer.parseInt(p[1]), p[2]);
            else if (p[0].equals("REMOVE")) ring.removeNode(Integer.parseInt(p[1]));
            else if (p[0].equals("ROUTE")) out.add("\\"" + ring.route(Integer.parseInt(p[1])) + "\\"");
        }
        System.out.println("[" + String.join(",", out) + "]");
    }
}`,
      'C++': `
#include <iostream>
#include <string>
#include <vector>
int main() {
    HashRing ring;
    std::vector<std::string> out;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "ADD") {
            int pos; std::string id;
            std::cin >> pos >> id;
            ring.addNode(pos, id);
        } else if (cmd == "REMOVE") {
            int pos; std::cin >> pos;
            ring.removeNode(pos);
        } else if (cmd == "ROUTE") {
            int pos; std::cin >> pos;
            out.push_back("\\"" + ring.route(pos) + "\\"");
        }
    }
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << out[i];
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
ring = HashRing()
out = []
for ln in sys.stdin.read().splitlines():
    if not ln.strip(): continue
    p = ln.split()
    if p[0] == "ADD": ring.addNode(int(p[1]), p[2])
    elif p[0] == "REMOVE": ring.removeNode(int(p[1]))
    elif p[0] == "ROUTE": out.append(f'"{ring.route(int(p[1]))}"')
print("[" + ",".join(out) + "]")`,
      JavaScript: `
const fs = require('fs');
const ring = new HashRing();
const out = [];
for (const ln of fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean)) {
  const p = ln.trim().split(/\\s+/);
  if (p[0] === 'ADD') ring.addNode(Number(p[1]), p[2]);
  else if (p[0] === 'REMOVE') ring.removeNode(Number(p[1]));
  else if (p[0] === 'ROUTE') out.push(JSON.stringify(ring.route(Number(p[1]))));
}
console.log('[' + out.join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: 'ADD 10 nodeA\nADD 50 nodeB\nROUTE 25\nROUTE 60\nREMOVE 10\nROUTE 60', expectedOutput: '["nodeB","nodeA","nodeB"]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: 'ROUTE 5\nADD 100 db1\nROUTE 100\nROUTE 101\nREMOVE 100\nROUTE 5', expectedOutput: '["NONE","db1","db1","NONE"]' },
    ],
  },
  {
    slug: 'log-aggregation-top-endpoints',
    title: 'HTTP Log Top-K Error Endpoints',
    difficulty: 'easy',
    patterns: ['Hash Table', 'Heap / Priority Queue', 'Sorting', 'Java Backend'],
    collection: 'java-backend',
    estimatedMinutes: 20,
    isSystem: true,
    statementMd:
      'Given an array of access-log records formatted as `"endpoint statusCode"` (e.g. `"/api/orders 500"`), filter only server error responses (`statusCode >= 500`), count errors per endpoint, and return the top `k` failing endpoints ordered by **descending error count** with ties broken lexicographically ascending.',
    constraints: [
      '1 <= logs.length <= 10^4',
      '1 <= k <= number of endpoints',
      'If fewer than k endpoints have 5xx errors, return all failing endpoints in order.',
    ],
    examples: [
      { input: 'logs = ["/pay 500", "/pay 503", "/auth 200", "/orders 500", "/auth 502"], k = 2', output: '["/pay","/auth"]' },
    ],
    hints: [
      { level: 1, title: 'Filter before aggregating', body: 'Ignore 2xx/3xx/4xx entries; only tally endpoints where `status >= 500`.' },
      { level: 2, title: 'Composite comparator', body: 'Compare counts descending first (`Integer.compare(b.count, a.count)`), then endpoint string ascending (`a.key.compareTo(b.key)`).' },
      { level: 3, title: 'Java Streams / PriorityQueue fluency', body: 'You can solve cleanly with `HashMap<String, Integer>` + min-heap or `entrySet().stream().sorted(...)`.' },
    ],
    editorial: {
      approachTitle: 'Filtered Frequency Map + Tie-Break Sort/Heap',
      summary: 'Parse status codes, count 5xx hits per endpoint, and extract the top `k` via comparator sorting or bounded min-heap.',
      walkthroughSteps: [
        'Split each log line into endpoint and integer status.',
        'If `status >= 500`, increment count in map.',
        'Sort/heap-select entries by `(count DESC, endpoint ASC)` and slice up to `k`.',
      ],
      timeComplexity: 'O(N + M log M) (or O(N + M log k) with heap)',
      spaceComplexity: 'O(M) distinct error endpoints',
      commonMistakes: ['Counting 4xx client errors along with 5xx.', 'Flipping tie-breaker direction.'],
    },
    optimalTimeComplexity: 'O(N + M log k)',
    optimalSpaceComplexity: 'O(M)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public List<String> topErrorEndpoints(List<String> logs, int k) {
        // Write your solution here
        return new ArrayList<>();
    }
}`,
      'C++': `#include <vector>
#include <string>
using namespace std;

class Solution {
public:
    vector<string> topErrorEndpoints(vector<string>& logs, int k) {
        return {};
    }
};`,
      Python: `class Solution:
    def topErrorEndpoints(self, logs: list[str], k: int) -> list[str]:
        return []`,
      JavaScript: `function topErrorEndpoints(logs, k) {
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int k = Integer.parseInt(br.readLine().trim());
        List<String> logs = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (!line.isEmpty()) logs.add(line);
        }
        List<String> out = new Solution().topErrorEndpoints(logs, k);
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < out.size(); i++) {
            if (i > 0) sb.append(",");
            sb.append("\\"").append(out.get(i)).append("\\"");
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <string>
#include <vector>
int main() {
    std::string kLine;
    std::getline(std::cin, kLine);
    int k = std::stoi(kLine);
    std::vector<std::string> logs;
    std::string ln;
    while (std::getline(std::cin, ln)) if (!ln.empty()) logs.push_back(ln);
    auto out = Solution().topErrorEndpoints(logs, k);
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << "\\"" << out[i] << "\\"";
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
lines = [ln.strip() for ln in sys.stdin.read().splitlines() if ln.strip()]
k = int(lines[0])
out = Solution().topErrorEndpoints(lines[1:], k)
print("[" + ",".join(f'"{x}"' for x in out) + "]")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
const k = Number(lines[0]);
const out = topErrorEndpoints(lines.slice(1), k);
console.log(JSON.stringify(out));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '2\n/pay 500\n/pay 503\n/auth 200\n/orders 500\n/auth 502', expectedOutput: '["/pay","/auth"]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '3\n/health 200\n/users 404', expectedOutput: '[]' },
      { orderIndex: 1, inputText: '2\n/b 500\n/a 500\n/c 500', expectedOutput: '["/a","/b"]' },
    ],
  },
  {
    slug: 'dependency-build-order',
    title: 'Microservice Startup Initialization Order',
    difficulty: 'medium',
    patterns: ['Graph', 'Topological Sort', 'Heap / Priority Queue', 'Java Backend'],
    collection: 'java-backend',
    estimatedMinutes: 30,
    isSystem: true,
    statementMd:
      'Given `numServices` microservices numbered `0 .. numServices - 1` and pairs `[service, dependency]` indicating `dependency` must start before `service`, compute a valid startup order. Whenever multiple services are ready simultaneously, start the **smallest service ID first** (`min-heap` tie-breaking). Return an empty list if a circular dependency makes startup impossible.',
    constraints: [
      '1 <= numServices <= 2000',
      '0 <= dependencies.length <= 5000',
    ],
    examples: [
      { input: 'numServices = 4, deps = [[2,0],[2,1],[3,2]]', output: '[0,1,2,3]' },
      { input: 'numServices = 2, deps = [[1,0],[0,1]]', output: '[]' },
    ],
    hints: [
      { level: 1, title: "Use Kahn's topological sort with a Min-Heap", body: 'Replace the standard FIFO queue in Kahn’s algorithm with a min-heap (`PriorityQueue<Integer>`) to satisfy deterministic smallest-ID tie-breaking.' },
      { level: 2, title: 'Edge direction', body: '`[service, dep]` creates edge `dep -> service` and increments `indegree[service]`.' },
      { level: 3, title: 'Detect cycles via processed count', body: 'If `order.size() != numServices`, return an empty array/list `[]`.' },
    ],
    editorial: {
      approachTitle: "Lexicographically Smallest Topological Sort (Min-Heap Kahn's)",
      summary: 'Maintain zero-indegree services inside a min-heap so ready dependencies always start in deterministic ascending order.',
      walkthroughSteps: [
        'Build adjacency list `dep -> service` and `indegree[service]++`.',
        'Insert all `s` with `indegree[s] == 0` into min-heap.',
        'Poll smallest `u`, append to result, decrement neighbors; enqueue newly zero-indegree nodes.',
        'If result size < `numServices`, return `[]`.',
      ],
      timeComplexity: 'O(V log V + E)',
      spaceComplexity: 'O(V + E)',
      commonMistakes: ['Returning partial topological order when a cycle leaves vertices unreachable.'],
    },
    optimalTimeComplexity: 'O(V log V + E)',
    optimalSpaceComplexity: 'O(V + E)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int[] startupOrder(int numServices, int[][] dependencies) {
        // Write your solution here
        return new int[0];
    }
}`,
      'C++': `#include <vector>
#include <queue>
using namespace std;

class Solution {
public:
    vector<int> startupOrder(int numServices, vector<vector<int>>& dependencies) {
        return {};
    }
};`,
      Python: `import heapq

class Solution:
    def startupOrder(self, numServices: int, dependencies: list[list[int]]) -> list[int]:
        return []`,
      JavaScript: `function startupOrder(numServices, dependencies) {
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int n = Integer.parseInt(br.readLine().trim());
        List<int[]> edges = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            edges.add(new int[]{Integer.parseInt(p[0]), Integer.parseInt(p[1])});
        }
        int[] out = new Solution().startupOrder(n, edges.toArray(new int[0][]));
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < out.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(out[i]);
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <vector>
int main() {
    int n;
    std::cin >> n;
    std::vector<std::vector<int>> edges;
    int a, b;
    while (std::cin >> a >> b) edges.push_back({a, b});
    auto out = Solution().startupOrder(n, edges);
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << out[i];
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
lines = [ln.strip() for ln in sys.stdin.read().splitlines() if ln.strip()]
n = int(lines[0])
edges = [[int(x) for x in ln.split()] for ln in lines[1:]]
out = Solution().startupOrder(n, edges)
print("[" + ",".join(str(x) for x in out) + "]")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
const n = Number(lines[0]);
const edges = lines.slice(1).map((l) => l.trim().split(/\\s+/).map(Number));
console.log('[' + startupOrder(n, edges).join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '4\n2 0\n2 1\n3 2', expectedOutput: '[0,1,2,3]' },
      { orderIndex: 1, inputText: '2\n1 0\n0 1', expectedOutput: '[]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '3\n0 2', expectedOutput: '[1,2,0]' },
      { orderIndex: 1, inputText: '3\n0 1\n1 2\n2 0', expectedOutput: '[]' },
    ],
  },
]
